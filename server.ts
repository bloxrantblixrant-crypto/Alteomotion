import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import { synthesizePluginFromPrompt } from "./src/engine/pluginSynthesizer.ts";
import {
  cancelCloudExportJob,
  checkFfmpegAvailable,
  createCloudExportJob,
  getCloudExportJob,
  startCloudExportJobProcessing,
} from "./src/server/cloudExportRunner.ts";

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "50mb" }));

  // Healthcheck endpoints for Cloud Run readiness / startup probes
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  // Source Code ZIP export endpoint for GitHub backup/publishing
  app.get("/api/export/source-zip", (_req, res) => {
    const zipPath = path.resolve(import.meta.dirname, "public", "alteo-studio-source.zip");
    if (fs.existsSync(zipPath)) {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="alteo-studio-source.zip"');
      fs.createReadStream(zipPath).pipe(res);
    } else {
      res.status(404).json({ error: "Source zip archive not found" });
    }
  });

  // Google Cloud CPU Video Export & Topaz AI Enhancement Endpoints
  app.get("/api/export/capabilities", async (_req, res) => {
    const ffmpeg = await checkFfmpegAvailable();
    res.json({
      cloudCpu: ffmpeg,
      ffmpeg,
      cores: os.cpus().length,
    });
  });

  app.post("/api/export/jobs", async (req, res) => {
    try {
      const ffmpeg = await checkFfmpegAvailable();
      if (!ffmpeg) {
        return res.status(503).json({ error: "Google Cloud CPU encoder unavailable on this host." });
      }
      const body = req.body || {};
      const mode =
        body.mode === "direct"
          ? "direct"
          : body.mode === "cloud-render"
            ? "cloud-render"
            : "hybrid";
      const job = createCloudExportJob({
        mode,
        inputFormat: body.inputFormat === "mjpeg" ? "mjpeg" : "video",
        width: Number(body.width) || 1080,
        height: Number(body.height) || 1920,
        fps: Number(body.fps) || 30,
        duration: Number(body.duration) || 4,
        format: body.format === "mov" || body.format === "webm" ? body.format : "mp4",
        bitrate:
          body.bitrate === "low" ||
          body.bitrate === "medium" ||
          body.bitrate === "high" ||
          body.bitrate === "master"
            ? body.bitrate
            : "high",
        topaz: {
          enabled: Boolean(body.topaz?.enabled),
          cartoon: Boolean(body.topaz?.cartoon),
          upscale4k: Boolean(body.topaz?.upscale4k),
          turbo: Boolean(body.topaz?.turbo),
        },
        directManifest: body.directManifest,
        composition: body.composition,
        mediaEntries: body.mediaEntries,
        audioClips: body.audioClips,
      });
      return res.json({
        jobId: job.id,
        status: job.status,
        mimeType: job.mimeType,
        extension: job.extension,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(400).json({ error: msg || "Invalid export job request" });
    }
  });

  app.post("/api/export/jobs/:jobId/input/:slot", (req, res) => {
    const job = getCloudExportJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Export job not found" });
    const rawSlot = String(req.params.slot || "");
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(rawSlot)) {
      return res.status(400).json({ error: "Invalid input slot identifier" });
    }
    const targetPath = path.join(job.workDir, `in_${rawSlot}.bin`);
    const ws = fs.createWriteStream(targetPath);
    let bytes = 0;
    req.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
    });
    req.pipe(ws);
    ws.on("finish", () => {
      job.uploadedSlots.set(rawSlot, targetPath);
      job.updatedAt = Date.now();
      res.json({ ok: true, slot: rawSlot, bytes });
    });
    ws.on("error", (err) => {
      res.status(500).json({ error: err.message || "Failed to store upload stream" });
    });
  });

  app.post("/api/export/jobs/:jobId/start", (req, res) => {
    const job = getCloudExportJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Export job not found" });
    void startCloudExportJobProcessing(job.id);
    res.json({ jobId: job.id, status: job.status });
  });

  app.get("/api/export/jobs/:jobId", (req, res) => {
    const job = getCloudExportJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Export job not found" });
    res.json({
      id: job.id,
      status: job.status,
      progress: job.progress,
      statusText: job.statusText,
      error: job.error,
      elapsedMs: job.elapsedMs,
      mimeType: job.mimeType,
      extension: job.extension,
    });
  });

  app.get("/api/export/jobs/:jobId/download", (req, res) => {
    const job = getCloudExportJob(req.params.jobId);
    if (!job || job.status !== "completed" || !job.outputPath || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: "Completed export file not ready" });
    }
    const stat = fs.statSync(job.outputPath);
    res.setHeader("Content-Type", job.mimeType || "video/mp4");
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("Content-Disposition", `attachment; filename="export.${job.extension}"`);
    fs.createReadStream(job.outputPath).pipe(res);
  });

  app.post("/api/export/jobs/:jobId/cancel", (req, res) => {
    const ok = cancelCloudExportJob(req.params.jobId);
    res.json({ ok });
  });

  // API endpoint for AI plugin generation
  app.post("/api/plugins/generate", async (req, res) => {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Prompt is required" });
    }

    // Attempt Gemini model generation if API key is configured
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const { GoogleGenAI, Type } = await import("@google/genai");
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });

        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `You are an expert Adobe After Effects plugin developer building plugins for ALTEO AE.
The user wants to create a custom plugin based on this request:
"${prompt}"

You MUST compose this plugin from one or more real supported engine effect modules in ALTEO AE so it visibly edits the clip immediately when applied!
Supported effectType values and their param keys:
- "deepGlow": { "radius": 0..120, "exposure": 0..100, "threshold": 0..100, "tintAmt": 0..100 }
- "glow": { "radius": 0..100, "intensity": 0..100, "threshold": 0..100 }
- "chromaticAberration": { "shift": 0..50, "angle": -180..180 }
- "rgbSplit": { "amount": 0..60, "angle": -180..180 }
- "glitch": { "amount": 0..100, "speed": 0..100, "blockSize": 5..80 }
- "vhs": { "noise": 0..100, "tracking": 0..100, "chromatic": 0..100 }
- "sShake": { "amplitude": 0..100, "frequency": 1..30 }
- "sBlurMoCurves": { "blur": 0..100, "zoom": 50..150, "rotate": -45..45 }
- "twixtorPro": { "speed": -400..400, "motionSensitivity": 0..100, "frameBlend": 0..2 }
- "gaussianBlur": { "radius": 0..60 }
- "directionalBlur": { "length": 0..150, "angle": -180..180 }
- "radialBlur": { "amount": 0..100 }
- "turbulentDisplace": { "amount": 0..100, "size": 5..100 }
- "waveWarp": { "height": 0..50, "width": 10..200, "speed": 0..50 }
- "brightness": { "brightness": -100..100 }
- "contrast": { "contrast": -100..100 }
- "saturation": { "saturation": -100..100 }
- "hue": { "hue": -180..180 }
- "tint": { "amount": 0..100 }
- "vignette": { "amount": 0..100, "size": 10..100 }
- "filmGrain": { "amount": 0..100, "size": 1..10 }
- "halftone": { "size": 2..30, "contrast": 0..100 }
- "cartoon": { "edge": 0..100, "levels": 2..16 }
- "lensFlare": { "brightness": 0..150, "size": 10..100 }

If the user asks for keyframes or animating an effect parameter over time (e.g. speed at start, middle, end), include entries in "keyframes" where "position" is normalized clip progress (0 = start, 0.5 = middle, 1 = end) and "value" is the target parameter value.
Return a JSON object describing the plugin and the exact stack of effects to apply.`,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                description: { type: Type.STRING },
                author: { type: Type.STRING },
                category: { type: Type.STRING },
                effects: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      type: { type: Type.STRING },
                      label: { type: Type.STRING },
                      params: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            key: { type: Type.STRING },
                            value: { type: Type.NUMBER },
                          },
                        },
                      },
                      keyframes: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            paramKey: { type: Type.STRING },
                            position: { type: Type.NUMBER },
                            value: { type: Type.NUMBER },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        });

        const rawText = response.text?.trim();
        if (rawText) {
          const pluginData = JSON.parse(rawText);
          if (pluginData && typeof pluginData === "object" && Array.isArray(pluginData.effects) && pluginData.effects.length > 0) {
            return res.json({ plugin: pluginData, synthesized: false });
          }
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn("Gemini plugin generation unavailable; falling back to procedural engine:", message);
      }
    }

    // Procedural synthesis fallback ensures user's plugin generation never fails
    try {
      const synthesizedPlugin = synthesizePluginFromPrompt(prompt);
      return res.json({ plugin: synthesizedPlugin, synthesized: true });
    } catch (synthErr: unknown) {
      const message = synthErr instanceof Error ? synthErr.message : String(synthErr);
      console.error("Plugin synthesizer error:", message);
      return res.status(500).json({ error: message || "Failed to generate plugin" });
    }
  });

  const distDir = path.resolve(import.meta.dirname, "dist");
  const distIndex = path.join(distDir, "index.html");
  const hasDist = fs.existsSync(distIndex);
  const isTsxRuntime =
    process.execArgv.some((arg) => arg.includes("tsx")) ||
    process.argv.some((arg) => arg.includes("tsx"));
  const isDevRuntime =
    process.env.NODE_ENV === "development" ||
    process.env.npm_lifecycle_event === "dev" ||
    isTsxRuntime;
  const serveStaticProd = hasDist && !isDevRuntime;

  if (serveStaticProd) {
    app.use(express.static(distDir, { maxAge: "1h" }));
    app.get("*", (_req, res) => {
      res.sendFile(distIndex);
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

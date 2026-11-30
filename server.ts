import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import fs from "fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";

// Initialize Gemini SDK server-side
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Build stats storage on disk
const DATA_DIR = join(__dirname, "data");
const STATS_FILE = join(DATA_DIR, "build_stats.json");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

interface BuildStat {
  plays: number;
  remixes: number;
  createdAt: number;
}

function loadStats(): Record<string, BuildStat> {
  try {
    if (fs.existsSync(STATS_FILE)) {
      return JSON.parse(fs.readFileSync(STATS_FILE, "utf-8"));
    }
  } catch {
    /* ignore */
  }
  return {};
}

function saveStats(stats: Record<string, BuildStat>) {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
  } catch {
    /* ignore */
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" },
  });

  // Socket.io real-time multiplayer room synchronization
  io.on("connection", (socket) => {
    socket.on("join-room", (roomName) => {
      socket.join(roomName);
      socket.to(roomName).emit("player-joined", { id: socket.id });
    });

    socket.on("player-state", (data) => {
      if (data && data.room) {
        socket.to(data.room).emit("remote-state", data);
      }
    });

    socket.on("disconnect", () => {
      // socket disconnected
    });
  });

  // API: Get build stats
  app.get("/api/builds/stats", (_, res) => {
    res.json(loadStats());
  });

  // API: Record a play (once per session)
  app.post("/api/builds/play", (req, res) => {
    const { buildId } = req.body;
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    const stats = loadStats();
    if (!stats[buildId]) {
      stats[buildId] = { plays: 0, remixes: 0, createdAt: Date.now() };
    }
    stats[buildId].plays += 1;
    saveStats(stats);
    res.json(stats[buildId]);
  });

  // API: Record a remix
  app.post("/api/builds/remix", (req, res) => {
    const { buildId } = req.body;
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    const stats = loadStats();
    if (!stats[buildId]) {
      stats[buildId] = { plays: 0, remixes: 0, createdAt: Date.now() };
    }
    stats[buildId].remixes += 1;
    saveStats(stats);
    res.json(stats[buildId]);
  });

  // API: Publish or update build stats
  app.post("/api/builds/publish", (req, res) => {
    const { buildId } = req.body;
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    const stats = loadStats();
    if (!stats[buildId]) {
      stats[buildId] = { plays: 0, remixes: 0, createdAt: Date.now() };
      saveStats(stats);
    }
    res.json(stats[buildId]);
  });

  // API: AI Character Generator with Gemini Flash & Server Validation & Offline Fallback
  app.post("/api/generate-character", async (req, res) => {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ error: "Missing prompt" });

    const localFallback = (text: string) => {
      const lower = text.toLowerCase();
      let headGear: "standard" | "visor" | "crown" | "hood" = "visor";
      let bodyArmor: "slim" | "mech" | "rogue" = "slim";
      let element: "fire" | "ice" | "gravity" = "fire";
      const trigger: "ON_DASH" | "ON_JUMP" | "ON_ATTACK" = "ON_DASH";
      let primaryColor = "#22d3ee";
      let aura = "#22d3ee";

      if (lower.includes("ninja") || lower.includes("hood") || lower.includes("shadow")) {
        headGear = "hood";
        bodyArmor = "rogue";
        primaryColor = "#b86bff";
        aura = "#d4a8ff";
      } else if (lower.includes("mech") || lower.includes("heavy") || lower.includes("tank") || lower.includes("armor")) {
        bodyArmor = "mech";
        headGear = "crown";
        primaryColor = "#ff5a2c";
        aura = "#ff7a33";
      } else if (lower.includes("ice") || lower.includes("frost") || lower.includes("cold")) {
        element = "ice";
        primaryColor = "#4cd2ff";
        aura = "#7defff";
      } else if (lower.includes("gravity") || lower.includes("void") || lower.includes("black hole")) {
        element = "gravity";
        primaryColor = "#b86bff";
        aura = "#d4a8ff";
      } else if (lower.includes("fire") || lower.includes("burn") || lower.includes("ember")) {
        element = "fire";
        primaryColor = "#ff5a2c";
        aura = "#ff7a33";
      }

      return {
        name: text.slice(0, 24).trim() || "Generated Fighter",
        headGear,
        bodyArmor,
        primaryColor,
        aura,
        stats: { speed: 35, health: 35, power: 30 },
        power: { trigger, element },
      };
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: `Create a game character spec based on this description (accepts Nigerian Pidgin and English): "${prompt}". Return strict JSON matching the required schema.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              headGear: { type: Type.STRING, description: "Must be exactly one of: standard, visor, crown, hood" },
              bodyArmor: { type: Type.STRING, description: "Must be exactly one of: slim, mech, rogue" },
              primaryColor: { type: Type.STRING, description: "Hex color code e.g. #22d3ee" },
              aura: { type: Type.STRING, description: "Hex color code e.g. #22d3ee" },
              stats: {
                type: Type.OBJECT,
                properties: {
                  speed: { type: Type.INTEGER },
                  health: { type: Type.INTEGER },
                  power: { type: Type.INTEGER },
                },
              },
              power: {
                type: Type.OBJECT,
                properties: {
                  trigger: { type: Type.STRING, description: "Must be exactly one of: ON_DASH, ON_JUMP, ON_ATTACK" },
                  element: { type: Type.STRING, description: "Must be exactly one of: fire, ice, gravity" },
                },
              },
            },
          },
        },
      });

      clearTimeout(timeout);
      const text = response.text;
      if (!text) throw new Error("Empty model response");

      const parsed = JSON.parse(text);

      // SERVER-SIDE VALIDATION & RESCALING
      const validHeads = ["standard", "visor", "crown", "hood"];
      const headGear = validHeads.includes(parsed.headGear) ? parsed.headGear : "visor";

      const validArmors = ["slim", "mech", "rogue"];
      const bodyArmor = validArmors.includes(parsed.bodyArmor) ? parsed.bodyArmor : "slim";

      const validTriggers = ["ON_DASH", "ON_JUMP", "ON_ATTACK"];
      const trigger = validTriggers.includes(parsed.power?.trigger) ? parsed.power.trigger : "ON_DASH";

      const validElements = ["fire", "ice", "gravity"];
      const element = validElements.includes(parsed.power?.element) ? parsed.power.element : "fire";

      let speed = Number(parsed.stats?.speed) || 35;
      let health = Number(parsed.stats?.health) || 35;
      let power = Number(parsed.stats?.power) || 30;

      const sum = speed + health + power;
      if (sum !== 100 && sum > 0) {
        speed = Math.round((speed / sum) * 100);
        health = Math.round((health / sum) * 100);
        power = 100 - (speed + health);
      } else if (sum <= 0) {
        speed = 35;
        health = 35;
        power = 30;
      }

      res.json({
        name: parsed.name || "AI Fighter",
        headGear,
        bodyArmor,
        primaryColor: parsed.primaryColor || "#22d3ee",
        aura: parsed.aura || "#22d3ee",
        stats: { speed, health, power },
        power: { trigger, element },
      });
    } catch {
      // Offline / Timeout fallback
      res.json(localFallback(prompt));
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(join(__dirname, "dist")));
    app.get("*", (_, res) => {
      res.sendFile(join(__dirname, "dist", "index.html"));
    });
  }

  const port = process.env.PORT || 3000;
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`[CHARAVERSE] Server running on http://0.0.0.0:${port}`);
  });
}

startServer();

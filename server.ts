import express from "express";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import { createServer as createViteServer } from "vite";

dotenv.config();

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json());

  // API endpoint for analysis
  app.post("/api/analyze", async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(400).json({
          error: "GEMINI_API_KEY is not configured in your environment secrets. Please configure it in the Settings -> Secrets panel."
        });
      }

      const { behaviorProfile, tasks, situation } = req.body;

      if (!tasks || !Array.isArray(tasks) || tasks.length === 0) {
        return res.status(400).json({ error: "No tasks provided for analysis." });
      }

      const ai = new GoogleGenAI({
        apiKey: apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const behaviorText = JSON.stringify(behaviorProfile || {}, null, 2);
      const tasksText = JSON.stringify(tasks, null, 2);
      const situationText = JSON.stringify(situation || {}, null, 2);

      const prompt = `You are a productivity expert assistant for the "Last-Minute Life Saver" app.
Your task is to analyze the user's situation and tasks, taking into account their historical performance patterns, and generate an actionable, high-impact rescue/salvation productivity plan.

BEHAVIOR PROFILE (Historical task completion rates from localStorage):
${behaviorText}

TASKS (Currently selected/added active tasks):
${tasksText}

SITUATION (Current energy, available time, preferred work window):
${situationText}

Please provide a highly customized response that is realistic and minimizes friction. If the user's state is "overwhelmed" or "very behind" or if any critical task category has high historical failure rate (>= 50% missed/late), set "rescuePlan.enabled" to true and outline a real survival plan where they cut/postpone non-essential tasks to guarantee success of essential ones.

You MUST respond with a JSON object that strictly conforms to the following schema:
- status: string ("Plan ready", "Needs input", or "Rescue mode")
- summary: string (encouraging and realistic summary of the approach)
- topPriority: object { taskName: string, reason: string, risk: "low" | "medium" | "high" }
- priorityList: array of { rank: integer, title: string, reason: string }
- nextActions: array of { actionText: string, estimatedMinutes: integer, bestTime: string }
- scheduleSuggestions: array of { timePill: string, taskName: string, reason: string }
- rescuePlan: object { enabled: boolean, goal: string, mustDoList: array of string, cutList: array of string, firstStep: string }
- productivityTip: string (a micro productivity tip specifically tailored for this user's current situation)`;

      const response = await ai.models.generateContent({
        model: "gemini-2.0-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              status: {
                type: Type.STRING,
                description: "Must be one of 'Plan ready', 'Needs input', or 'Rescue mode'."
              },
              summary: {
                type: Type.STRING,
                description: "A summary text paragraph explaining the generated schedule, why it is structured this way, and motivational support."
              },
              topPriority: {
                type: Type.OBJECT,
                properties: {
                  taskName: { type: Type.STRING },
                  reason: { type: Type.STRING, description: "Why this task must be done first." },
                  risk: { type: Type.STRING, description: "Must be 'low', 'medium', or 'high'." }
                },
                required: ["taskName", "reason", "risk"]
              },
              priorityList: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rank: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    reason: { type: Type.STRING }
                  },
                  required: ["rank", "title", "reason"]
                }
              },
              nextActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    actionText: { type: Type.STRING, description: "Actionable mini-step." },
                    estimatedMinutes: { type: Type.INTEGER, description: "Estimated minutes to complete." },
                    bestTime: { type: Type.STRING, description: "E.g., '6:00 PM'." }
                  },
                  required: ["actionText", "estimatedMinutes", "bestTime"]
                }
              },
              scheduleSuggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timePill: { type: Type.STRING, description: "A friendly time slot, e.g., '18:00 - 18:30'." },
                    taskName: { type: Type.STRING },
                    reason: { type: Type.STRING }
                  },
                  required: ["timePill", "taskName", "reason"]
                }
              },
              rescuePlan: {
                type: Type.OBJECT,
                properties: {
                  enabled: { type: Type.BOOLEAN, description: "Set to true if user's state is 'overwhelmed' or 'very behind', or if task failure rates are 50%+. Else false." },
                  goal: { type: Type.STRING, description: "A realistic survival goal." },
                  mustDoList: { type: Type.ARRAY, items: { type: Type.STRING }, description: "List of absolute critical tasks." },
                  cutList: { type: Type.ARRAY, items: { type: Type.STRING }, description: "List of tasks to cut or postpone to survive." },
                  firstStep: { type: Type.STRING, description: "The single simplest starting step to break freeze." }
                },
                required: ["enabled", "goal", "mustDoList", "cutList", "firstStep"]
              },
              productivityTip: {
                type: Type.STRING,
                description: "A customized micro productivity tip based on the user's focus patterns."
              }
            },
            required: [
              "status",
              "summary",
              "topPriority",
              "priorityList",
              "nextActions",
              "scheduleSuggestions",
              "rescuePlan",
              "productivityTip"
            ]
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No response content received from Gemini API.");
      }

      const planData = JSON.parse(responseText.trim());
      res.json(planData);
    } catch (error: any) {
      console.error("Gemini API Error in /api/analyze:", error);
      
      if (error?.status === 429 || error?.message?.includes("429") || error?.message?.includes("Quota")) {
        return res.status(429).json({
          error: "Too many requests — please wait a minute."
        });
      }

      res.status(500).json({
        error: error?.message || "Internal server error occurred while analyzing tasks."
      });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();

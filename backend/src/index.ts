import { pushRoutes } from "./push";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import type { HealthResponse } from "@emplio/shared";
import { cloud, loadCloud } from "./cloud";
import { authRoutes } from "./auth";
import { chatRoutes } from "./chat";
import { voiceRoutes } from "./voice";
import { browserRoutes } from "./browser";
import { deviceRoutes } from "./device-routes";
import { deviceLiveRoutes } from "./browser-host";
import { loginRoutes } from "./logins";
import { setupRoutes } from "./setup";
import { fileRoutes } from "./files";
import { teamRoutes } from "./team";
import { integrationRoutes } from "./integrations";
import { whatsappLinkRoutes } from "./integrations/own/whatsapp_linked/link";
import { gitProxyRoutes } from "./git-proxy";
import { liveRoutes } from "./sandbox";
import { automationRoutes, startAutomations } from "./automations";
import { searchRoutes } from "./search";
import { recordSearchRoutes } from "./records-search";
import { settingsRoutes } from "./settings";
import { modelRoutes } from "./models";
import { approvalRoutes } from "./approvals";
import { skillRoutes } from "./skills";
import { mentionRoutes } from "./mentions";
import { databaseRoutes } from "./database";
import { knowledgeRoutes } from "./knowledge";
import { contactRoutes } from "./contacts";
import { projectRoutes } from "./projects";
import { serviceRoutes } from "./services";
import { mcpRoutes } from "./mcp";
import { startHeartbeat } from "./heartbeat";
import { expireAsking, jobRoutes, markOrphanedJobs } from "./jobs";
import { agentRoutes } from "./agents";
import { tooMany } from "./rate";
import { resumeCutOff } from "./resume";
import { channelRoutes } from "./channels";
import { telegram } from "./channels/telegram";
import { whatsapp, whatsappRoutes } from "./channels/whatsapp";
import { startTasks, taskRoutes } from "./tasks";
import { clientRoutes } from "./clients";
import { fieldRoutes } from "./fields";
import { processRoutes } from "./processes";
import { importRoutes } from "./imports";
import { madeRoutes, removeOldVersions } from "./made";
import { linkTitleRoutes } from "./link-title";
import { chargeSleptBoxes } from "./sandbox";
import { releases, version } from "./changelog";
import { loadAppCredentials } from "./app-credentials";

// sign-in apps' ids and secrets saved from the console, over the settings file's (app-credentials.ts)
await loadAppCredentials();
setInterval(() => void loadAppCredentials().catch((error) => console.error("reloading app credentials failed", error)), 60_000).unref();

// Emplio Cloud's own parts, when this checkout has the private cloud/ folder (cloud.ts)
if (await loadCloud()) console.log("Emplio Cloud parts loaded");

// A proxy on this machine, if there is one, says who's really asking
const app = Fastify({ logger: true, trustProxy: process.env.TRUST_PROXY ?? "loopback" });
// Per address, before a body is read. Not for the payment and app webhooks, which come from a few shared addresses and
// are signed, nor this machine's own requests. Generous: a whole office can share one address.
const MINUTE = 60_000;
app.addHook("onRequest", async (req, reply) => {
  const path = req.url.split("?")[0]!;
  // and not for computers' own calls (/live, /git), which carry their own keys: all of a server's computers share its one address
  if (path.startsWith("/webhooks/") || path.startsWith("/live/") || path.startsWith("/git/") || /^(::1|127\.|::ffff:127\.)/.test(req.ip)) return;
  const upload = req.method === "POST" && (path === "/uploads" || path === "/imports" || path === "/transcribe");
  if (tooMany(`ip:${req.ip}`, 1000, MINUTE) || (upload && tooMany(`upload:${req.ip}`, 30, MINUTE)))
    return reply.code(429).send({ error: "Too many requests. Wait a minute and try again." });
});
await app.register(cors, {
  // dev: allow any origin so the app works from other devices on the wifi
  origin: process.env.NODE_ENV === "production" ? process.env.FRONTEND_URL : true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  credentials: true,
});
await app.register(cookie);
// device files and browser messages travel in these frames
await app.register(websocket, { options: { maxPayload: 256 * 1024 * 1024 } });
await app.register(authRoutes);
await app.register(chatRoutes);
await app.register(voiceRoutes);
await app.register(pushRoutes);
await app.register(browserRoutes);
await app.register(loginRoutes);
await app.register(setupRoutes);
await app.register(fileRoutes);
await app.register(teamRoutes);
await app.register(integrationRoutes);
await app.register(whatsappLinkRoutes);
await app.register(gitProxyRoutes);
await app.register(liveRoutes);
await app.register(automationRoutes);
await app.register(knowledgeRoutes);
await app.register(contactRoutes);
await app.register(projectRoutes);
await app.register(serviceRoutes);
await app.register(databaseRoutes);
await app.register(mcpRoutes);
await app.register(searchRoutes);
await app.register(recordSearchRoutes);
await app.register(settingsRoutes);
await app.register(modelRoutes);
await app.register(approvalRoutes);
await app.register(skillRoutes);
await app.register(mentionRoutes);
await app.register(jobRoutes);
await app.register(agentRoutes);
await app.register(channelRoutes);
await app.register(whatsappRoutes);
await app.register(taskRoutes);
await app.register(clientRoutes);
await app.register(fieldRoutes);
await app.register(processRoutes);
await app.register(madeRoutes);
await app.register(linkTitleRoutes);
await app.register(importRoutes);
await app.register(cloud.browser.browserHostRoutes);
await app.register(deviceRoutes);
await app.register(deviceLiveRoutes);
await app.register(cloud.storage.storageRoutes);
for (const routes of cloud.routes) await app.register(routes);

// open screens compare version with the one they first saw, and offer a refresh when it changes
app.get("/health", async (): Promise<HealthResponse> => ({ ok: true, version }));
app.get("/changelog", async () => releases);

await app.listen({ port: Number(process.env.PORT ?? 4000), host: "0.0.0.0" });
await startAutomations();
await markOrphanedJobs();
const expire = () => void expireAsking().catch((error) => console.error("expiring unanswered jobs failed", error));
expire();
setInterval(expire, 3_600_000);
// older file versions, only when both limits are set (.env.example); without them every version is kept
const keep = Number(process.env.FILE_VERSIONS_KEEP);
const days = Number(process.env.FILE_VERSIONS_DAYS);
if (Number.isInteger(keep) && keep >= 1 && Number.isInteger(days) && days >= 1) {
  const clean = () => void removeOldVersions(keep, new Date(Date.now() - days * 86_400_000)).catch((error) => console.error("removing old file versions failed", error));
  clean();
  setInterval(clean, 3_600_000);
}
await resumeCutOff();
startHeartbeat();
startTasks();
// paid work measured after the fact (credit.ts): computer time once a box sleeps, browsers once they've stopped
setInterval(chargeSleptBoxes, 60_000);
for (const job of cloud.jobs) job();
await telegram.start();
await whatsapp.start();

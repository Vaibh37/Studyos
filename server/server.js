const { logError } = require("./utils/safeLogger");
const { createServerLifecycle, closeSocketHttpServer } = require("./utils/serverLifecycle");
const mongoose = require("mongoose");
const express =
  require("express");

const http =
  require("http");

const cors =
  require("cors");

const {
  Server,
} =
  require("socket.io");

// =========================================
// LOAD ENV FIRST
// =========================================

require(
  "dotenv"
).config();

// =========================================
// CONFIG
// =========================================

const corsOptions =
  require(
    "./config/corsOptions"
  );

const connectDB =
  require(
    "./config/db"
  );

const {
  globalApiLimiter,
} =
  require(
    "./middleware/rateLimiters"
  );

const {
  connectSocialDB,
} =
  require(
    "./config/socialDb"
  );

const { trustedProxyHops } = require("./utils/clientIp");
const {
  blockBannedApiIp,
  blockBannedSocketIp,
  disconnectBannedSockets,
} = require("./middleware/ipBans");

// =========================================
// SOCKET
// =========================================

const socketAuth =
  require(
    "./socket/socketAuth"
  );

const registerLiveStudySocket =
  require(
    "./socket/liveStudySocket"
  );

const registerGroupTypingSocket =
  require(
    "./socket/groupTypingSocket"
  );

const registerGroupReactionSocket =
  require(
    "./socket/groupReactionSocket"
  );

// =========================================
// ROUTES
// =========================================

const systemRoutes =
  require(
    "./routes/systemRoutes"
  );

const dashboardRoutes = require("./routes/dashboardRoutes");

const taskRoutes =
  require(
    "./routes/taskRoutes"
  );

const subjectRoutes =
  require(
    "./routes/subjectRoutes"
  );

const noteRoutes =
  require(
    "./routes/noteRoutes"
  );

const eventRoutes =
  require(
    "./routes/eventRoutes"
  );

const studySessionRoutes =
  require(
    "./routes/studySessionRoutes"
  );

const authRoutes =
  require(
    "./routes/authRoutes"
  );

const flashcardRoutes = require("./routes/flashcardRoutes");
const accountDeletionRoutes = require("./routes/accountDeletionRoutes");

const leaderboardRoutes =
  require(
    "./routes/leaderboardRoutes"
  );

const groupRoutes =
  require(
    "./routes/groupRoutes"
  );

// =========================================
// APP
// =========================================


const groupAttachmentRoutes =
  require("./routes/groupAttachmentRoutes");

const securityAdminRoutes = require("./routes/securityAdminRoutes");

const { getAuthenticatedUserRoom } = require("./utils/groupRoomAccess");
const {
  migrateUploadAuthorizationTtlIndex,
  runGroupOrphanSweep,
} = require("./services/r2OrphanSweep");
const { registerSocketInboundProtection } = require("./utils/socketInboundProtection");
const { createSocketAdmission } = require("./utils/socketAdmission");
const appCheckGuard = require("./middleware/appCheckGuard");
const { createProductionMetrics } = require("./utils/productionMetrics");
const {
  validateApiRequest,
  validateParsedJson,
  safeApiErrorHandler,
} = require("./middleware/apiRequestSafety");
const {
  SOCKET_SESSION_CHECK_MS,
  enforceSocketExpiry,
  disconnectInvalidFirebaseSockets,
} = require("./utils/firebaseSocketSessionGuard");

const app =
  express();
app.disable("x-powered-by");
let accountMcpRuntime=null;
const accountMcpEnabled=process.env.STUDYOS_MCP_READ_ONLY_ENABLED==="true";
const accountMcpDiscoveryEnabled = process.env.STUDYOS_MCP_DISCOVERY_ENABLED === "true";

// =========================================
// TRUST RENDER REVERSE PROXY
// =========================================

app.set(
  "trust proxy",
  trustedProxyHops()
);

const PORT =
  process.env.PORT ||
  5000;

// =========================================
// HTTP SERVER
// =========================================

const server =
  http.createServer(
    app
  );

// Bound slow HTTP headers/bodies. Attachments upload directly to R2, so
// the application API does not need multi-minute request-body timeouts.
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

// =========================================
// SOCKET.IO
// =========================================

const admitSocket = createSocketAdmission();
const io =
  new Server(
    server,
    {
      cors: corsOptions,
      allowRequest: (request, callback) => {
        if (lifecycle.draining) return callback("Server restarting", false);
        admitSocket(request, (error, allowed) => {
          if (lifecycle.draining) return callback("Server restarting", false);
          callback(error, allowed);
        });
      },
      maxHttpBufferSize: 32 * 1024,
      connectTimeout: 30_000,
    }
  );

// =========================================
// SOCKET AUTH
// =========================================

io.use(blockBannedSocketIp);
io.use(appCheckGuard.socket);

io.use(
  socketAuth
);

// =========================================
// MAKE IO AVAILABLE TO EXPRESS
// =========================================

app.set(
  "io",
  io
);

// =========================================
// MIDDLEWARE
// =========================================

const productionMetrics = createProductionMetrics({ activeSocketCount: () => io.sockets.sockets.size });
const lifecycle = createServerLifecycle({
  closeTransport: () => closeSocketHttpServer(io, server),
  // Mongoose.disconnect closes all its connections, including socialDB.
  closeDatabases: () => mongoose.disconnect(),
  flushMetrics: () => productionMetrics.flush(),
  logError,
});
// Mount before CORS/auth so rejected requests and rate limits are counted.
app.use("/api", productionMetrics.middleware);

// Apply even to early rejections (CORS, rate limit, bans, malformed bodies).
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  next();
});
app.use(cors(corsOptions));
app.use(lifecycle.rejectNewRequests);

// =========================================
// GLOBAL API RATE LIMIT
// =========================================

app.use(
  "/api",
  globalApiLimiter
);

app.use("/api", blockBannedApiIp);

// Reject oversized/unsupported requests before JSON body parsing.
app.use("/api", validateApiRequest);

// Explicitly preserve Express's existing 100kb JSON parser budget.
app.use(express.json({ limit: "100kb", strict: true }));
app.use("/api", validateParsedJson);
// Audit mode or explicit enforcement; disabled by default until rollout.
app.use("/api", appCheckGuard.http);


// =========================================
// ROOT
// =========================================

app.get(
  "/",
  (
    req,
    res
  ) => {
    res.json({
      message:
        "StudyOS API is running",

      api:
        "/api",

      health:
        "/api/health",

      status:
        "/api/status",

      uptime:
        "/api/uptime",
    });
  }
);

// =========================================
// SYSTEM / OBSERVABILITY
// =========================================

app.use(
  "/api",
  systemRoutes
);

// =========================================
// AUTH
// =========================================

app.use(
  "/api/auth",
  authRoutes
);

app.use("/api/account", accountDeletionRoutes);

// Separate read-only OAuth resource; never bypass the existing browser
// Firebase/App Check routes. Disabled by default and fail closed on startup.
if(accountMcpEnabled){
  app.use("/api/mcp-link",(req,res,next)=>accountMcpRuntime
    ? accountMcpRuntime.linkRouter(req,res,next)
    : res.status(503).json({message:"Account linking unavailable."}));
  app.use("/mcp/oauth/token",globalApiLimiter,blockBannedApiIp,(req,res,next)=>accountMcpRuntime?.tokenRouter
    ? accountMcpRuntime.tokenRouter(req,res,next)
    : res.status(404).json({error:"unavailable"}));
}
if (accountMcpEnabled || accountMcpDiscoveryEnabled) {
  app.all(["/mcp/account","/.well-known/oauth-protected-resource/mcp/account"],
    globalApiLimiter,blockBannedApiIp,validateApiRequest,
    async(req,res)=>{
      const {serveAccountMcp}=await import("./mcp/accountRuntime.mjs");
      return serveAccountMcp(accountMcpRuntime,req,res);
    });
  app.use("/mcp",safeApiErrorHandler);
}


// Disabled unless STUDYOS_SECURITY_ADMIN_UID is configured.
app.use("/api/security", securityAdminRoutes);

// =========================================
// STUDYOS ROUTES
// =========================================

app.use("/api/dashboard", dashboardRoutes);
app.use("/api/flashcards", flashcardRoutes);

app.use(
  "/api/tasks",
  taskRoutes
);

app.use(
  "/api/subjects",
  subjectRoutes
);

app.use(
  "/api/notes",
  noteRoutes
);

app.use(
  "/api/events",
  eventRoutes
);

app.use(
  "/api/study-sessions",
  studySessionRoutes
);

// =========================================
// SOCIAL / STUDY GROUPS
// =========================================

app.use(
  "/api/groups",
  groupRoutes
);

// =========================================
// LEADERBOARD
// =========================================

app.use(
  "/api/leaderboard",
  leaderboardRoutes
);

// =========================================
// SOCKET CONNECTION
// =========================================

const { createStudyRoomPresence } = require("./socket/studyRoomSocket");
const { loadDeskProgress } = require("./utils/studyDesk");
const studyRoomPresence = createStudyRoomPresence(io, { loadProgress: loadDeskProgress });
io.studyRoomPresence = studyRoomPresence;

io.on(
  "connection",
  (
    socket
  ) => {
    if (lifecycle.draining) return socket.conn.close();
    if (!enforceSocketExpiry(socket)) return;
    appCheckGuard.recordAuthenticatedSocket(socket);
    productionMetrics.socketOpened();
    socket.once("disconnect", productionMetrics.socketClosed);

    // Fail early before any event handler can query MongoDB or broadcast.
    // Limit by authenticated account across every open tab and device.
    registerSocketInboundProtection(socket);
    studyRoomPresence.register(socket);

    // Every authenticated connection has a private revocation room.
    socket.join(getAuthenticatedUserRoom(socket.user.uid));

    // =====================================
    // LIVE STUDY / CHAT EVENTS
    // =====================================

    registerLiveStudySocket(
      io,
      socket
    );

    // =====================================
    // GROUP TYPING EVENTS
    // =====================================

    registerGroupTypingSocket(
      io,
      socket
    );

    // =====================================
    // GROUP REACTION EVENTS
    // =====================================

    registerGroupReactionSocket(
      io,
      socket
    );

  }
);

// =========================================
// GROUP ATTACHMENTS
// =========================================

app.use(
  "/api/groups",
  groupAttachmentRoutes
);

// =========================================
// API 404
// =========================================

app.use(
  "/api",
  (
    req,
    res
  ) => {
    res
      .status(
        404
      )
      .json({
        message:
          "StudyOS API route not found",
      });
  }
);


// Sanitize body parsing, CORS and unexpected handler errors. Do not leak
// invalid payloads, token values or backend stack traces to API clients.
app.use("/api", safeApiErrorHandler);

// =========================================
// START SERVER
// =========================================

const startServer =
  async () => {
    try {
      await Promise.all([
        connectDB(),
        connectSocialDB(),
      ]);
      if (lifecycle.draining) return;

      if(accountMcpEnabled){
        try{
          const {createAccountMcpRuntime,readAccountMcpConfig,mcpSyntheticDatabaseName}=await import("./mcp/accountRuntime.mjs");
          const {getAppCheck}=require("firebase-admin/app-check");
          let testOptions;
          if (readAccountMcpConfig(process.env).testUids) {
            if (mongoose.connection.name === mcpSyntheticDatabaseName) throw Error("MCP test database must be separate");
            const isolated = mongoose.connection.useDb(mcpSyntheticDatabaseName, { useCache: true });
            testOptions = {
              testDatabase: isolated.db,
              data: require("./mcp/accountData").loadAccountTestData(isolated),
            };
          }
          accountMcpRuntime=await createAccountMcpRuntime({
            env:process.env,db:mongoose.connection.db,mongoClient:mongoose.connection.getClient(),
            firebaseAuth:require("./config/firebaseAdmin"),
            verifyAppCheckToken:token=>getAppCheck().verifyToken(token),
            ...testOptions
          });
        }catch{
          // Existing application startup is independent of optional MCP.
          // Never log provider tokens or consent details.
          console.warn("StudyOS account MCP disabled: initialization failed");
        }
      } else if (accountMcpDiscoveryEnabled) {
        try {
          const { createAccountMcpDiscoveryRuntime } = await import("./mcp/accountRuntime.mjs");
          accountMcpRuntime = createAccountMcpDiscoveryRuntime(process.env);
        } catch {
          console.warn("StudyOS account MCP discovery disabled: initialization failed");
        }
      }

      // Remove the legacy TTL index that discarded upload records before
      // their R2 objects could be reconciled.
      try {
        await migrateUploadAuthorizationTtlIndex();
      } catch (migrationError) {
        logError("R2 upload authorization index migration failed:", migrationError);
      }

      if (lifecycle.draining) return;

      // Audit by default. An explicit server-side environment variable is
      // required before the sweep can delete any actual R2 object.
      // Cursor and confirmations are persisted in social MongoDB.
      const orphanMode = process.env.STUDYOS_R2_ORPHAN_MODE || "audit";
      let orphanSweepRunning = false;
      const sweepOrphans = async () => {
        if (orphanMode === "off" || orphanSweepRunning) return;
        orphanSweepRunning = true;
        try {
          await runGroupOrphanSweep({
            mode: orphanMode === "delete" ? "delete" : "audit",
          });
        } catch (error) {
          logError("R2 orphan audit failed:", error);
        } finally {
          orphanSweepRunning = false;
        }
      };
      if (orphanMode !== "off") {
        lifecycle.schedule(sweepOrphans, 30 * 1000);
        lifecycle.schedule(sweepOrphans, 2 * 60 * 60 * 1000, true);
      }

      // Existing sockets can outlive their original Firebase ID token.
      // Recheck revocation/disabled state and disconnect expired sessions.
      let firebaseRecheckRunning = false;
      lifecycle.schedule(async () => {
        if (firebaseRecheckRunning) return;
        firebaseRecheckRunning = true;
        try {
          const result = await disconnectInvalidFirebaseSockets(io);
          if (result.disconnected) {
            console.log("Firebase auth recheck disconnected sockets:",
              result.disconnected);
          }
        } catch (error) {
          logError("Firebase socket session recheck failed:", error);
        } finally {
          firebaseRecheckRunning = false;
        }
      }, SOCKET_SESSION_CHECK_MS, true);

      lifecycle.schedule(() =>
        disconnectBannedSockets(io).catch((error) => {
          logError("IP ban socket recheck failed:", error);
        }), 30 * 1000, true);

      lifecycle.schedule(() => productionMetrics.flush(), 5 * 60 * 1000, true);

      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(PORT, () => {
          server.off("error", reject);
          console.log(`StudyOS server running on port ${PORT}`);
          console.log("Socket.IO ready");
          resolve();
        });
      });
    } catch (error) {
      logError("SERVER STARTUP ERROR:", error);

      process.exit(1);
    }
  };

const startup = startServer();

// The isolated E2E launcher imports this file and owns its own signal cleanup
// (it drops only disposable databases). Production runs server.js directly.
if (require.main === module) {
  let shutdownRequested = false;
  const shutdown = signal => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    console.info("StudyOS shutdown requested:", signal);
    lifecycle.shutdown(startup).then(success => {
      console.info("StudyOS shutdown finished:", success ? "clean" : "incomplete");
      process.exit(success ? 0 : 1);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}




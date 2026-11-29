const { ANDROID_ORIGIN, androidAppId } = require("./androidClient");
// =========================================================
// STUDYOS CORS CONFIG
// =========================================================

const allowedOrigins = [
  // Local Vite development
  "http://localhost:5173",
  "http://127.0.0.1:5173",

  // Alternate Vite development port
  "http://localhost:5174",
  "http://127.0.0.1:5174",

  // Vite preview
  "http://localhost:4173",
  "http://127.0.0.1:4173",

  // Production frontend
  process.env.FRONTEND_URL,
].filter(Boolean);

// =========================================================
// OPTIONS
// =========================================================

const corsOptions = {
  origin(origin, callback) {
    /*
      Requests without an Origin header can come from
      tools, server-to-server requests, Postman, etc.
    */

    if (!origin) {
      return callback(
        null,
        true
      );
    }

    if (origin === ANDROID_ORIGIN && androidAppId()) return callback(null, true);

    if (
      allowedOrigins.includes(
        origin
      )
    ) {
      return callback(
        null,
        true
      );
    }

    return callback(
      Object.assign(new Error("Origin not allowed"), { code: "ORIGIN_DENIED" })
    );
  },

  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Firebase-AppCheck",
  ],

  credentials: false,
};

module.exports =
  corsOptions;
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import path from "node:path";
import { HttpError } from "./http-error.js";
import { rootRouter } from "./routes/index.js";
import { paymentWebhookHandler } from "./routes/payments.js";

// Postgres error codes that mean "bad input", not "server broke".
const PG_CLIENT_ERRORS: Record<string, number> = {
  "23503": 400, // foreign key violation (references a row that doesn't exist)
  "23505": 409, // unique violation
  "22P02": 400, // invalid text representation
};

// Express 5 forwards errors thrown in async handlers here, so a failed
// request always gets a response instead of hanging.
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ message: err.message });
    return;
  }
  const pgStatus = PG_CLIENT_ERRORS[err?.code ?? err?.cause?.code];
  if (pgStatus) {
    res.status(pgStatus).json({ message: "Invalid request." });
    return;
  }
  if (typeof err?.status === "number" && err.status < 500) {
    // body-parser / multer errors (bad JSON, file too large) carry a status.
    res.status(err.status).json({ message: err.message });
    return;
  }
  console.error(err);
  res.status(500).json({ message: "Internal server error." });
};

/**
 * Builds the configured Express application without binding a listening socket,
 * allowing tests and server startup to share identical middleware and routes.
 */
export function createApp() {
  const app = express();
  app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173" }));
  // Before express.json(): the webhook's signature covers the raw bytes.
  app.post("/webhooks/payments", express.raw({ type: "*/*", limit: "1mb" }), paymentWebhookHandler);
  app.use(express.json());
  // LocalDiskStorage (spec section 8) writes here; served as-is for local
  // dev. A real deployment serves proof documents from S3/R2 directly and
  // this line goes away.
  app.use("/uploads", express.static(path.resolve(process.cwd(), "uploads")));
  app.use(rootRouter);
  app.use(errorHandler);
  return app;
}

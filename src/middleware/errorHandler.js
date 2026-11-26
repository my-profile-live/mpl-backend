import { ApiError } from "../utils/ApiError.js";
import ErrorLog from "../models/ErrorLog.js";

export function notFoundHandler(req, res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  let { statusCode, message } = err;

  // Mongoose validation error
  if (err.name === "ValidationError") {
    statusCode = 400;
    message = Object.values(err.errors).map((e) => e.message).join(", ");
  }
  // Mongoose duplicate key
  if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyPattern || {})[0] || "field";
    message =
      field === "code" ? "This code is already in use."
      : field === "shortCode" ? "This short link is already in use."
      : field === "loginId" ? "This login id is already taken."
      : `An account with this ${field} already exists.`;
  }
  // Mongoose bad ObjectId — do not echo the raw value back to the client.
  if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid id.";
  }

  statusCode = statusCode || 500;
  message = message || "Internal server error";

  if (!err.isOperational || statusCode >= 500) {
    console.error("[unhandled error]", err);
    /* Kept for the control center. Query strings, headers and bodies are not stored. */
    ErrorLog.create({
      kind: "server",
      message: String(err?.message || "Error").slice(0, 300),
      stack: String(err?.stack || "").slice(0, 1500),
      method: req.method,
      path: String(req.originalUrl || req.url).split("?")[0].slice(0, 160),
      statusCode,
    }).catch(() => {});
  }

  if (!err.isOperational && statusCode >= 500) {
    message = "Internal server error";
  }

  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    details: err.isOperational ? err.details || undefined : undefined,
  });
}

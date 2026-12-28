import { S3Client } from "@aws-sdk/client-s3";
import { PrismaPg } from "@prisma/adapter-pg";
import { Redis } from "ioredis";
import { Pool } from "pg";
import { connectionString, dbIsLoopback, redisUrl } from "./config.js";
import { PrismaClient } from "./generated/prisma/index.js";
import { makeCache } from "./lib/cache.js";

// P4: Explicit pool limits prevent connection exhaustion on free-tier Postgres.
const pool = new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: process.env.NODE_ENV === "production" && !dbIsLoopback ? { rejectUnauthorized: true } : false,
});
const adapter = new PrismaPg(pool);
export const prisma = new PrismaClient({ adapter });
export const redis = new Redis(redisUrl);
export const cache = makeCache(redis);
export const s3 = new S3Client({
  region: process.env.S3_REGION || "us-east-1",
  endpoint: process.env.S3_ENDPOINT || "http://localhost:9000",
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID || "minioadmin",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "minioadmin",
  },
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
});

export const queueConnection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
});
export const workerConnection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
});

// P3: Namespaced prefix prevents Redis key collisions if the instance is shared.
// Braces enable hash-slot consistency on Redis Cluster.
export const QUEUE_PREFIX = "{gem}";

import { PrismaClient } from "@prisma/client";
import { fenceLegacyPrismaWrites } from "@/lib/agent/write-fence";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

const basePrisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = basePrisma;

export const prisma = fenceLegacyPrismaWrites(basePrisma);

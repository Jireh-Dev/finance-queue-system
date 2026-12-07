import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

/**
 * Extracts a sanitized error code and message for server logs and diagnostic 500 JSON payloads,
 * redacting any database connection strings.
 */
export function getSafeErrorDetails(error: unknown): {
  code: string;
  details: string;
  meta?: unknown;
  stack?: string;
} {
  const errObj = error as { code?: string; message?: string; meta?: unknown; stack?: string } | null;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const details = rawMessage.replace(/postgres(?:ql)?:\/\/\S+/gi, '[REDACTED_DB_URL]');
  return {
    code: errObj?.code || 'INTERNAL_ERROR',
    details,
    meta: errObj?.meta,
    stack: errObj?.stack,
  };
}

export default prisma;


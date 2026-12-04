/**
 * Neon pooler URL is correct for the running API.
 * Direct (non-pooler) URL is only for prisma migrate / db push from CLI.
 * node-pg often fails with channel_binding=require — strip it for runtime.
 */
export declare function resolveRuntimeDatabaseUrl(): string;
//# sourceMappingURL=database-url.d.ts.map
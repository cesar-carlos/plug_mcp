import { z } from "zod";
import { expectedStructureSchema } from "../../domain/persona-v2/source-schema.js";
import { sourceDiscoverySchema } from "../../domain/persona-v2/source-discovery.js";
import type {
  SqlColumnMetadata,
  SqlQueryDescription,
} from "../../domain/ports/plug-server-gateway.port.js";

const nonblank = z.string().refine((value) => value.trim().length > 0);
const expectedSource = z.strictObject({
  version: z.literal(1),
  dialect: sourceDiscoverySchema.shape.dialect,
  identityHash: sourceDiscoverySchema.shape.identityHash,
});
const query = z.strictObject({
  accessToken: nonblank,
  agentId: nonblank,
  clientToken: nonblank.max(8192),
  sql: nonblank,
  params: z.record(z.string(), z.unknown()).optional(),
  database: nonblank.max(500).regex(/^[^;{}\r\n\0]+$/),
  expectedSource: expectedSource.optional(),
  expectedStructure: expectedStructureSchema.optional(),
});
const hasSourceForStructure = (value: z.infer<typeof query>) =>
  !value.expectedStructure || !!value.expectedSource;
export const describeInput = query.refine(hasSourceForStructure);
export const readOnlyInput = query
  .extend({
    queryRequestId: nonblank.optional(),
    options: z.strictObject({
      readOnly: z.literal(true),
      maxRows: z.int().positive().optional(),
      timeoutMs: z.int().positive().optional(),
      page: z.int().positive().optional(),
      pageSize: z.int().positive().optional(),
      requestServerTimings: z.boolean().optional(),
    }),
  })
  .refine(hasSourceForStructure);

const dimension = z.int().nonnegative().optional();
export const extraColumnFields = z.object({
  ordinal: z.int().positive().max(1024).optional(),
  native_type: nonblank.max(256).optional(),
  size: dimension,
  precision: dimension,
  scale: dimension,
});
export const normalizedFields = (
  fields: z.infer<typeof extraColumnFields>,
): Pick<SqlColumnMetadata, "ordinal" | "nativeType" | "size" | "precision" | "scale"> => {
  const { native_type, ...numeric } = fields;
  return { ...numeric, ...(native_type !== undefined ? { nativeType: native_type } : {}) };
};

const column = z.strictObject({
  ...extraColumnFields.shape,
  name: nonblank.min(1).max(256),
  ordinal: z.int().positive(),
  odbc_type: z.int().optional(),
  type_system: z.enum(["odbc_fast", "odbc"]).optional(),
  nullable: z.boolean().optional(),
});
const description = z.strictObject({
  contractVersion: z.literal(1),
  column_metadata: z
    .array(column)
    .min(1)
    .max(1024)
    .refine((columns) =>
      columns.every(
        (item, index) =>
          item.ordinal === index + 1 &&
          (item.odbc_type === undefined) === (item.type_system === undefined),
      ),
    ),
});

export function parseDescription(raw: unknown): SqlQueryDescription | null {
  const parsed = description.safeParse(raw);
  if (!parsed.success) return null;
  return {
    contractVersion: 1,
    columnsMetadata: parsed.data.column_metadata.map(
      ({ name, ordinal, odbc_type, type_system, nullable, ...extra }) => ({
        name,
        ordinal,
        ...normalizedFields(extra),
        ...(odbc_type !== undefined ? { odbcType: odbc_type } : {}),
        ...(type_system !== undefined ? { typeSystem: type_system } : {}),
        ...(nullable !== undefined ? { nullable } : {}),
      }),
    ),
  };
}

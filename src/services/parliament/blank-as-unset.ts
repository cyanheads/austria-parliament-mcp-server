/** src/services/parliament/blank-as-unset.ts — optional text controls in MCP forms. */
import { z } from '@cyanheads/mcp-ts-core';

/** Treat an empty form value as omitted before applying the field validator. */
export const blankAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value: z.input<T> | '' | undefined) => (value === '' ? undefined : value),
    schema.optional(),
  );

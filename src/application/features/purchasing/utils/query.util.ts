import { TransformFnParams } from 'class-transformer';

/** Query-string boolean: "true" / "false" (anything else = not given). */
export const toOptionalBoolean = ({ value }: TransformFnParams): boolean | undefined => {
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return undefined;
};

/** Upper-cases text (GSTIN, PAN, IFSC); null and undefined pass through. */
export const toUpperText = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

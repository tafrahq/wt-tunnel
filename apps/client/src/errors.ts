import { Schema } from 'effect';

/*
 * The alias stops `unicorn/throw-new-error` from reading this class factory, whose name ends in
 * `Error`, as an error thrown without `new`.
 */
const { TaggedError: taggedErrorClass } = Schema;

class WtTunnelError extends taggedErrorClass<WtTunnelError>()('WtTunnelError', {
  message: Schema.String,
}) {}

export { WtTunnelError };

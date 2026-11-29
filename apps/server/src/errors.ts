import { Schema } from 'effect';

/*
 * The alias stops `unicorn/throw-new-error` from reading this class factory, whose name ends in
 * `Error`, as an error thrown without `new`.
 */
const { TaggedError: taggedErrorClass } = Schema;

/** An expected failure, with a message written for the person at the terminal. */
class ServerError extends taggedErrorClass<ServerError>()('ServerError', {
  message: Schema.String,
}) {}

export { ServerError };

import { Effect, Schema } from 'effect';

/*
 * The alias stops `unicorn/throw-new-error` from reading this class factory, whose name ends in
 * `Error`, as an error thrown without `new`.
 */
const { TaggedError: taggedErrorClass } = Schema;

class InfraError extends taggedErrorClass<InfraError>()('InfraError', {
  message: Schema.String,
}) {}

/** Replaces a failure with an InfraError whose message, written for the user, says what failed. */
const failWith = (message: string) => Effect.mapError(() => new InfraError({ message }));

export { failWith, InfraError };

import { serverConfigFileName } from '@tafrahq/wt-tunnel-contract/server-config';
import { Schema } from 'effect';

/** Where the Machine finds the server folder's files. */
const guestDir = '/etc/wt-tunnel-server';

/**
 * Every uploaded file is readable by every user in the Machine. Fly's docs do not say who owns the
 * files it writes, and the server runs as the image's unprivileged `node` user, so 0600 could leave
 * them unreadable. A tighter mode would hide nothing anyway: Fly also puts every app secret, these
 * files' contents included, in the environment of the Machine's processes.
 */
const guestMode = 0o444;

/** The arguments the stack appends to the image's `wt-tunnel-server start` entrypoint. */
const serverArgs = ['--config', `${guestDir}/${serverConfigFileName}`];

/** The Fly secret that holds a file's base64 content: a valid environment variable name. */
const secretNameOf = (name: string) =>
  `WT_TUNNEL_FILE_${name.toUpperCase().replaceAll(/[^A-Z0-9]/gu, '_')}`;

/** A server folder file as the CLI hands it to the stack. */
const Upload = Schema.Struct({ base64: Schema.String, name: Schema.String });
type Upload = typeof Upload.Type;

const UploadsJson = Schema.fromJsonString(Schema.Array(Upload));

/** Where Fly writes a file in the Machine, and from which secret. */
const machineFileOf = (name: string) => ({
  guestPath: `${guestDir}/${name}`,
  mode: guestMode,
  secretName: secretNameOf(name),
});

export { UploadsJson, guestMode, machineFileOf, secretNameOf, serverArgs };

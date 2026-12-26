import { msg } from "gt-i18n";
import { MarkedText, translatableMessage } from "../errors/translatable.ts";
import * as Schema from "effect/Schema";

/** Cancellation is cooperative: settle only after the underlying work has stopped. */
export type VoiceTranscriptionOptions = {
  readonly signal: AbortSignal;
};

export type VoiceStreamingSession = {
  readonly finish: (options: VoiceTranscriptionOptions) => Promise<string>;
};

export type PreparedVoiceTranscription = {
  readonly locale: string;
  /**
   * Runs alongside capture once recording starts. Resolves with the transcript when it
   * transcribed live, or null when `transcribe` still runs after the recording stops.
   * A rejection stops the recording.
   */
  readonly start?: (uri: string, options: VoiceTranscriptionOptions) => Promise<string | null>;
  readonly transcribe: (uri: string, options: VoiceTranscriptionOptions) => Promise<string>;
  /** Present when audio streams during capture; `finish` then replaces `transcribe`. */
  readonly streaming?: VoiceStreamingSession | undefined;
};

export type VoiceTranscriber = {
  readonly prepare: (options: VoiceTranscriptionOptions) => Promise<PreparedVoiceTranscription>;
};

// Android can reconnect while a file is being recorded. Keep the original grant, but
// prepare against the current connection when finishing or retrying the same take.
export function reconnectingFileTranscriber(
  initial: VoiceTranscriber,
  current: () => VoiceTranscriber | null,
): VoiceTranscriber {
  return {
    async prepare(options) {
      let source: VoiceTranscriber | null = initial;
      let prepared = await initial.prepare(options);
      return {
        get locale() {
          return prepared.locale;
        },
        async transcribe(uri, options) {
          const next = current();
          if (!next) {
            throw new VoiceTranscriptionError({
              code: "unavailable",
              ...translatableMessage(msg("Voice transcription is not available.")),
            });
          }
          if (next !== source) prepared = await next.prepare(options);
          source = null; // A retry must not reuse a failed preflight or its aborted signal.
          return prepared.transcribe(uri, options);
        },
      };
    },
  };
}

const VoiceTranscriptionErrorCode = Schema.Literals([
  "unavailable",
  "unsupported-locale",
  "preparation-failed",
  "transcription-failed",
  "cancelled",
]);
export type VoiceTranscriptionErrorCode = typeof VoiceTranscriptionErrorCode.Type;

export class VoiceTranscriptionError extends Schema.TaggedError<VoiceTranscriptionError>()(
  "VoiceTranscriptionError",
  {
    code: VoiceTranscriptionErrorCode,
    message: Schema.String,
    i18nMessage: Schema.optionalKey(MarkedText),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export function throwIfVoiceTranscriptionAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new VoiceTranscriptionError({
      code: "cancelled",
      ...translatableMessage(msg("Voice transcription was cancelled.")),
    });
  }
}

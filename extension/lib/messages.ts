import type { NewApplication, PostingRef } from '../../shared/applications';

/** A file in transit between extension parts (Chrome messages are JSON, so bytes go as base64). */
export interface ResumePayload {
  name: string;
  /** Canonical MIME type (see resumeMime). */
  type: string;
  data: string;
}

/** Content script -> background: an application was just submitted. */
export interface LogApplicationMessage {
  type: 'log-application';
  app: NewApplication;
  ref: PostingRef | null;
}

/** Content script -> background: a resume was picked on an application form in this tab. */
export interface StashResumeMessage {
  type: 'stash-resume';
  file: ResumePayload;
  /** The posting the form belongs to, when the URL says. */
  postingKey: string | null;
}

/** Toast -> background: attach this resume to the application just logged. */
export interface AttachResumeMessage {
  type: 'attach-resume';
  postingKey: string;
  file: ResumePayload;
}

/** Popup -> background: run Google sign-in (the popup closes when the auth window opens). */
export interface GoogleSignInMessage {
  type: 'sign-in-google';
}

/** Popup -> background: try to save queued logs now. */
export interface FlushQueueMessage {
  type: 'flush-queue';
}

export type Message =
  | LogApplicationMessage
  | StashResumeMessage
  | AttachResumeMessage
  | GoogleSignInMessage
  | FlushQueueMessage;

interface LogNames {
  company: string;
  role: string | null;
  posting_key: string;
  /** File name of the resume linked to this application, if any. */
  resume: string | null;
}

export type LogResult =
  | ({ ok: true; duplicate: boolean } & LogNames)
  | ({ ok: false; queued: true; reason: 'signed-out' | 'error' } & LogNames);

export type AttachResult = { ok: true; file_name: string; queued: boolean } | { ok: false; error: string };

export const QUEUE_KEY = 'primora:pending-logs';

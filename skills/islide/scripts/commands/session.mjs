import { createAgentApi, InvalidInput } from '../api/client.mjs';
import { createSession, sessionOperations } from '../api/session.mjs';
import { BudgetExpired, Failure, Interrupted, sleepWithDeadline } from '../https.mjs';

export const DEFAULT_WAIT_SECONDS = 120;
export const MAX_WAIT_SECONDS = 600;

function waitSeconds(value = String(DEFAULT_WAIT_SECONDS)) {
  if (!/^-?\d+$/.test(value)) throw new InvalidInput();
  const seconds = Number(value);
  if (seconds < 0) throw new InvalidInput('--wait must be non-negative');
  return Math.min(seconds, MAX_WAIT_SECONDS);
}

function retryInterval(value) {
  if (Number.isInteger(value) && value > 0) return Math.min(MAX_WAIT_SECONDS, value);
  if (JSON.isRawJSON(value) && /^[1-9][0-9]*$/.test(value.rawJSON)) return MAX_WAIT_SECONDS;
  return 3;
}

async function waitForSelection(readStatus, seconds, signal) {
  const deadline = seconds ? performance.now() + seconds * 1000 : undefined;
  let last;
  try {
    for (;;) {
      last = await readStatus(deadline);
      if (!seconds || last.code !== 0 || last.data?.status !== 'pending') return last;
      await sleepWithDeadline(retryInterval(last.data.retry_after_seconds), deadline, signal);
    }
  } catch (error) {
    if (error instanceof BudgetExpired || error instanceof Interrupted) {
      if (last) return last;
      const message = error instanceof Interrupted ? 'Wait interrupted' : 'Wait budget expired before receiving a status';
      throw new Failure(message);
    }
    throw error;
  }
}

export async function dispatchSession(action, args = {}) {
  const { session_id, wait, signal } = args;
  switch (action) {
    case 'create':
      return createSession(createAgentApi(signal), args);
    case 'cancel':
      return sessionOperations(session_id).cancel(createAgentApi(signal));
    case 'wait':
    case 'fetch': {
      const seconds = waitSeconds(wait);
      const session = sessionOperations(session_id);
      const api = createAgentApi(signal);
      const last = await waitForSelection(deadline => session.status(api, deadline), seconds, signal);
      if (action === 'wait' || signal?.aborted || last.code !== 0 || last.data?.status !== 'selected') return last;
      return session.fetch(api);
    }
    default:
      throw new InvalidInput();
  }
}

import type { Missing } from '../core/netblock.ts';

/** What the athlete reads when a save is refused. Only for codes that prove that nothing was created. */
export const WORDS: Record<string, string> = {
  reauth: 'Your Hevy connection has ended. Connect again. Nothing was lost.',
  forbidden: 'Hevy refused this request. The app may be missing a permission.',
  // Hevy does not say which limit was reached: 5 minutes for requests and routines, 24 hours for workouts.
  rate_limited: 'Hevy has reached a request limit. Some limits end within 5 minutes, and the one for saving workouts within 24 hours. Nothing was saved. Try again later.',
  routine_limit: 'Your Hevy account has no room for another routine. Nothing was saved.',
  invalid: 'Hevy did not accept this data. Nothing was saved.',
  other_account: 'This is a different Hevy account from the one that started. Nothing was saved.',
  too_old: 'This workout is more than 30 days old, so No Sled cannot save it. Nothing was sent.',
  conflict: 'This save does not match the one that was started. Nothing was sent. Preview it again.',
  register_down: 'We could not check whether this was already saved, so nothing was sent. Try again in a moment.',
  register_full: 'No Sled already has as many saves on record as it can keep for this account, so nothing was sent. Each record is deleted 40 days after it last changed.',
};

/** What the athlete reads when a read fails. It says nothing about any save, because a read cannot know. */
export const READING: Record<string, string> = {
  reauth: 'Your Hevy connection has ended. Connect again.',
  forbidden: 'Hevy refused this request. The app may be missing a permission.',
  rate_limited: 'Hevy has reached a request limit. Try again in a few minutes.',
  not_found: 'Hevy could not find it.',
  hevy_down: 'Hevy is not responding. Try again in a moment.',
  unreadable: 'Hevy sent an answer that we could not read. Try again in a moment.',
  invalid: 'Hevy did not accept this request.',
  other_account: 'A different Hevy account is connected now.',
  conflict: 'It does not match the save on record.',
  register_down: 'Our record of saves is not answering. Try again in a moment.',
  register_full: 'The record of saves of this account is full.',
  server: 'Something went wrong on our side.',
  offline: 'You seem to be offline.',
  unknown_outcome: 'You seem to be offline.',
};

const DOUBT = 'We could not verify the save. Your workout may already be in Hevy, so do not save it again until it has been checked.';
/** The save may have happened and the check failed. The reason of the failure says nothing about the save. */
export const unverified = (code: string): string => `${DOUBT} ${READING[code] ?? READING.server}`;

/** Why a search could not settle whether the workout is in Hevy. */
export function unsettled(why: string, r: { waitS?: number }): string {
  return {
    in_progress: 'It is still being saved. Check again in half a minute.',
    too_soon: `It is not in Hevy yet, but it could still arrive. Check again in ${Math.max(1, Math.ceil((r.waitS ?? 60) / 60))} min.`,
    incomplete: 'Your list in Hevy changed while we were looking, or does not match its own count, so we cannot be sure. Check again.',
    unreadable: unverified('unreadable'),
    too_long: 'Your list in Hevy is too long for us to be sure that it is not there. Open Hevy and look.',
    possible_match: 'Hevy has a workout that could be this one, but its No Sled code is missing. Open Hevy and look.',
  }[why] ?? 'We cannot be sure yet. Check again.';
}

const NEEDS: Record<Missing, string> = { level_unknown: 'the machine level', load_unknown: 'the load', machine_unknown: 'the machine name' };
export const notComparable = (missing: readonly Missing[]) =>
  missing.length ? `This block cannot be compared yet. To compare it later, add ${missing.map((m) => NEEDS[m]).join(' and ')}. You can also save it as it is.` : '';

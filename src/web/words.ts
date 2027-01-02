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
  too_old: 'This workout is more than 30 days old, so Roxcost cannot save it. Nothing was sent.',
  conflict: 'This save does not match the one that was started. Nothing was sent. Preview it again.',
  register_down: 'We could not check whether this was already saved, so nothing was sent. Try again in a moment.',
  register_full: 'Roxcost already has as many saves on record as it can keep for this account, so nothing was sent. Each record is deleted 40 days after it last changed.',
};

/** Why an exercise could not be added to the athlete's own list. Nothing else was sent. */
export const OWN_WORDS: Record<string, string> = {
  forbidden: 'Hevy did not let Roxcost add exercises to your list. You can add them yourself, as said below.',
  exercise_limit: 'Your Hevy account has no room for another exercise of your own. Free accounts can have 7.',
  pending: 'We cannot tell yet if the exercise was added to your list. Wait two minutes and try again. Your list is read first, so one that is there is not added again.',
  exercise_type: 'Your list already has an exercise with that name, and Roxcost cannot use it for this target. Rename it or delete it in Hevy, or choose another one below.',
  // The second time in a row, whatever the reason.
  twice: 'It did not work the second time either, so Roxcost stops trying for this plan. Look in Hevy for the exercise. If it is there, read your list again. If not, add it yourself as said below, or choose another one.',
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

/** The connection ended without anybody pressing Disconnect. `stored`: this browser lets the page keep things. */
export const ended = (stored: boolean): string => `${READING.reauth} ${stored
  ? 'Your form and any save that is not verified come back when you connect the same account.'
  : 'This browser does not let us store anything, so your form and any save that is not verified are only in this tab. They come back if you connect the same account from another tab and leave this one open.'}`;
/** After Disconnect, with a save that nobody has verified. */
export const stillWaiting = (stored: boolean): string => stored
  ? 'One save is not verified yet. It stays in this browser until you connect the same account and check it.'
  : 'One save is not verified yet, and this browser does not let us store it. It is only in this tab. If you close it, look for the workout in Hevy before you save it again.';

/** Why a search could not settle whether the workout is in Hevy. */
export function unsettled(why: string, r: { waitS?: number }): string {
  return {
    in_progress: 'It is still being saved. Check again in half a minute.',
    too_soon: `It is not in Hevy yet, but it could still arrive. Check again in ${Math.max(1, Math.ceil((r.waitS ?? 60) / 60))} min.`,
    incomplete: 'Your list in Hevy changed while we were looking, or does not match its own count, so we cannot be sure. Check again.',
    unreadable: unverified('unreadable'),
    superseded: 'Another check or another try went on at the same time, so this answer is out of date. Your workout may be in Hevy. Check again.',
    too_long: 'Your list in Hevy is too long for us to be sure that it is not there. Open Hevy and look.',
    possible_match: 'Hevy has a workout that could be this one, but its No Sled code is missing. Open Hevy and look.',
  }[why] ?? 'We cannot be sure yet. Check again.';
}

const NEEDS: Record<Missing, string> = { level_unknown: 'the machine level', load_unknown: 'the load', machine_unknown: 'the machine name' };
export const notComparable = (missing: readonly Missing[]) =>
  missing.length ? `This block cannot be compared yet. To compare it later, add ${missing.map((m) => NEEDS[m]).join(' and ')}. You can also save it as it is.` : '';

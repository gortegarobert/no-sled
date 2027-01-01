import type { Missing } from '../core/netblock.ts';

/** What the athlete reads for each error code. None of them may promise more than we know. */
export const WORDS: Record<string, string> = {
  reauth: 'Your Hevy connection has ended. Connect again. Nothing was lost.',
  forbidden: 'Hevy refused this request. The app may be missing a permission.',
  // Hevy does not say which limit was reached: 5 minutes for requests and routines, 24 hours for workouts.
  rate_limited: 'Hevy has reached a request limit. Some limits end within 5 minutes, and the one for saving workouts within 24 hours. Nothing was saved. Try again later.',
  routine_limit: 'Your Hevy account has no room for another routine. Nothing was saved.',
  not_found: 'Hevy could not find it.',
  hevy_down: 'Hevy is not responding. Try again in a moment.',
  invalid: 'Hevy did not accept this data. Nothing was saved.',
  other_account: 'This is a different Hevy account from the one that started. Nothing was saved.',
  too_old: 'This workout is more than 30 days old, so No Sled cannot save it. Nothing was sent.',
  conflict: 'This save does not match the one that was started. Nothing was sent. Preview it again.',
  register_down: 'We could not check whether this was already saved, so nothing was sent. Try again in a moment.',
  server: 'Something went wrong on our side.',
  offline: 'You seem to be offline.',
};

/** Why a search could not settle whether the workout is in Hevy. */
export function unsettled(why: string, r: { waitS?: number }): string {
  return {
    in_progress: 'It is still being saved. Check again in half a minute.',
    too_soon: `It is not in Hevy yet, but it could still arrive. Check again in ${Math.max(1, Math.ceil((r.waitS ?? 60) / 60))} min.`,
    incomplete: 'Your workout list changed while we were looking, so we cannot be sure. Check again.',
    possible_match: 'Hevy has a workout that could be this one, but its No Sled code is missing. Open Hevy and look.',
  }[why] ?? 'We cannot be sure yet. Check again.';
}

const NEEDS: Record<Missing, string> = { level_unknown: 'the machine level', load_unknown: 'the load', machine_unknown: 'the machine name' };
export const notComparable = (missing: readonly Missing[]) =>
  missing.length ? `This block cannot be compared yet. To compare it later, add ${missing.map((m) => NEEDS[m]).join(' and ')}. You can also save it as it is.` : '';

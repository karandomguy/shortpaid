import { runDeadlineCheck } from './service/reminders';

/** Called by Forge once a day (scheduledTrigger in manifest.yml). */
export const deadlineCheck = async () => {
  const count = await runDeadlineCheck(new Date().toISOString().slice(0, 10));
  console.log(`Deadline check: ${count} reminders`);
  return { statusCode: 200 };
};

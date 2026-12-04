/** What a breakpoint aims at: `service` `null` and no labels aim at every instance. */
export interface Target {
  service: string | null;
  labels: Readonly<Record<string, string>>;
}

/** The part of an instance a target looks at. */
export interface Aimed {
  service: string | undefined;
  labels: Readonly<Record<string, string>>;
}

/** Whether the instance has the target's `service` and every one of its labels with the same value. */
export const matchesTarget = (target: Target, instance: Aimed): boolean => {
  if (target.service !== null && target.service !== instance.service) {
    return false;
  }
  return Object.entries(target.labels).every(
    ([name, value]) => Object.hasOwn(instance.labels, name) && instance.labels[name] === value,
  );
};

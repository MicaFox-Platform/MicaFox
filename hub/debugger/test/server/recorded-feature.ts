import type { Feature, FeatureAccess, FeatureEvent } from "@micafox/hub-core";

import { debuggerFeature } from "../../src/server/index.js";

/** An event the debugger published, with the organization it published it in. */
export interface Published extends FeatureEvent {
  orgId: string;
}

// The debugger's SDK module, with the events it publishes recorded too
const recordedProtocol = (record: Pick<Recording, "published">): NonNullable<Feature["protocol"]> => {
  const { protocol } = debuggerFeature;
  if (protocol === undefined) {
    throw new Error("The debugger has no protocol module");
  }
  return {
    ...protocol,
    create: (access) =>
      protocol.create({
        ...access,
        publish: (event) => {
          access.publish(event);
          record.published.push(event);
        },
      }),
  };
};

/** What a test reads back of what the debugger asked of the hub. */
export interface Recording {
  published: Published[];
  resends: Array<[string, string]>;
}

/** The debugger as the hub runs it, with what it asks of the hub recorded on the way through. */
export const recordedFeature = (record: Recording): Feature => ({
  ...debuggerFeature,
  protocol: recordedProtocol(record),
  server: async (app, access) => {
    const recording: FeatureAccess = {
      ...access,
      publish: (context, event) => {
        access.publish(context, event);
        record.published.push({ ...event, orgId: context.membership.orgId });
      },
      sdk: {
        resend: async (environmentId, module) => {
          record.resends.push([environmentId, module]);
          await access.sdk.resend(environmentId, module);
        },
      },
    };
    await debuggerFeature.server(app, recording);
  },
});

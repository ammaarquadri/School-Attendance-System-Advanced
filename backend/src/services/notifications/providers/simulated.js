import crypto from 'node:crypto';

/**
 * Simulation provider (the default). It NEVER contacts WhatsApp: it only pretends a message was
 * handed to a provider so the whole workflow can be exercised. Ids start with "SIM-".
 * failureRate (0..1) makes some sends fail on purpose to exercise FAILED handling and retry.
 */
export function createSimulatedProvider({ failureRate = 0, random = Math.random } = {}) {
  return {
    name: 'simulated',
    simulated: true,
    async send() {
      if (failureRate > 0 && random() < failureRate) throw new Error('Simulated provider failure (SIMULATED_FAILURE_RATE)');
      return { providerMessageId: `SIM-${crypto.randomUUID().slice(0, 8).toUpperCase()}` };
    },
  };
}

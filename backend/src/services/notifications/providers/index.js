import { createSimulatedProvider } from './simulated.js';
import { createWhatsappCloudProvider } from './whatsappCloud.js';

export function createProvider(config) {
  const n = config.notifications;
  if (n.provider === 'whatsapp_cloud') return createWhatsappCloudProvider(n);
  return createSimulatedProvider({ failureRate: n.simulateFailureRate });
}

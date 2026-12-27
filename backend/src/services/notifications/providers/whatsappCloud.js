/**
 * WhatsApp Business Cloud API adapter (Meta). Disabled unless NOTIFICATION_PROVIDER=whatsapp_cloud.
 *
 * IMPORTANT - business-initiated messages (which absence alerts are) must use a message TEMPLATE
 * approved by Meta. Set WHATSAPP_TEMPLATE_NAME to the approved template; its body must have
 * exactly 3 variables, in this order:  {{1}} student name, {{2}} class (e.g. "1-A"), {{3}} date (e.g. "19 Nov 2026").
 * Without a template name the adapter sends free-form text, which WhatsApp only delivers inside a
 * 24-hour customer-service window (fine for testing with your own number, not for production).
 *
 * This adapter was verified only against a mocked HTTP layer (see tests); it has NOT been run
 * against the real Meta API because that needs your credentials.
 */
export function createWhatsappCloudProvider(cfg, { fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  if (!cfg.whatsappToken || !cfg.whatsappPhoneNumberId) {
    throw new Error('WhatsApp Cloud provider needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID');
  }
  const url = `https://graph.facebook.com/${cfg.whatsappApiVersion}/${cfg.whatsappPhoneNumberId}/messages`;

  return {
    name: 'whatsapp_cloud',
    simulated: false,
    async send({ to, message, context }) {
      const recipient = to.replace(/^\+/, '');
      const body = cfg.whatsappTemplateName
        ? {
            messaging_product: 'whatsapp', to: recipient, type: 'template',
            template: {
              name: cfg.whatsappTemplateName,
              language: { code: cfg.whatsappTemplateLanguage },
              components: [{ type: 'body', parameters: [context.studentName, context.classLabel, context.dateText].map((text) => ({ type: 'text', text })) }],
            },
          }
        : { messaging_product: 'whatsapp', to: recipient, type: 'text', text: { preview_url: false, body: message } };

      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.whatsappToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw new Error(`WhatsApp request failed: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`WhatsApp API error ${res.status}: ${json?.error?.message || 'unknown error'}`);
      const id = json?.messages?.[0]?.id;
      if (!id) throw new Error('WhatsApp API returned no message id');
      return { providerMessageId: id };
    },
  };
}

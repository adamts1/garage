/* The demo form and the chat button both open this WhatsApp number.
   International format, no "+". Phone and email render only when set. */
export const CONTACT = {
  whatsapp: '972525600493',
  phone: '',
  email: '',
};

export const whatsappUrl = (text?: string) =>
  `https://wa.me/${CONTACT.whatsapp}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export const AGENCY_URL = 'https://tsityat.com';

/**
 * The store pages of the mobile app.
 * The Android app is in a closed test, so it has no public page yet.
 * An empty value shows the button without a link.
 */
export const STORE_LINKS = {
  appStore: 'https://apps.apple.com/il/app/id6790709441',
  googlePlay: '',
};

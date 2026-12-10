/* The public face of Garagiox, at /marketing/ (Hebrew) and /marketing/ar/
   (Arabic). A page of its own, loaded by main.tsx beside the app — it shares
   no state, styles or routing with it. Title, description and structured data
   live in the two HTML files, where crawlers and link previews read them. */

import { useCallback, useState, type FormEvent, type ReactElement } from 'react';
import { useAccessibilitySettings, type AccessibilitySettings } from './accessibility';
import AccessibilityMenu from './AccessibilityMenu';
import { AGENCY_URL, CONTACT, whatsappUrl } from './contact';
import { COPY, type LandingCopy } from './copy';
import { FEATURE_ICONS } from './icons';
import { ImageLightbox, ZoomableImage, type ZoomImage } from './ImageZoom';
import { LANDING_PATHS, type Lang } from './languages';
import styles from './landing.module.css';
import StoreBadges from './StoreBadges';

const SECTIONS = ['features', 'how', 'screens', 'faq', 'demo'] as const;

type Section = (typeof SECTIONS)[number];

interface TitledText {
  title: string;
  body: string;
}

interface GalleryShot extends TitledText {
  image: string;
  alt: string;
}

/**
 * The size of the screenshot files, so the page keeps their place before they load.
 */
const DESKTOP_SIZE = { width: 1200, height: 654 };
const PHONE_SIZE = { width: 540, height: 1173 };
const TABLET_SIZE = { width: 940, height: 1371 };

function screenshot(name: string, alt: string, size: { width: number; height: number }): ZoomImage {
  return {
    src: `/marketing/images/${name}.webp`,
    alt,
    ...size,
  };
}

function SectionHead({ eyebrow, title, lead }: { eyebrow: string; title: string; lead?: string }): ReactElement {
  return (
    <header className={styles.sectionHead}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      <h2>{title}</h2>
      {lead && <p className={styles.lead}>{lead}</p>}
    </header>
  );
}

/**
 * The page writes the settings into data attributes.
 * The CSS reads the attributes, so the settings need no inline styles.
 */
function accessibilityAttributes(settings: AccessibilitySettings): Record<string, string> {
  return {
    'data-text-size': settings.textSize,
    'data-display': settings.options.join(' '),
  };
}

export default function LandingPage({ lang }: { lang: Lang }): ReactElement {
  const copy: LandingCopy = COPY[lang];
  const other: Lang = lang === 'he' ? 'ar' : 'he';
  const [accessibility, setAccessibility] = useAccessibilitySettings();
  const [zoomedImage, setZoomedImage] = useState<ZoomImage | null>(null);

  /**
   * The function keeps one identity across renders,
   * so the open image does not set up its key handler again on each render.
   */
  const closeZoom = useCallback((): void => {
    setZoomedImage(null);
  }, []);

  /**
   * The page has no server for leads.
   * Thus the form opens a WhatsApp message with the details.
   * The conversation continues there in any case.
   */
  function requestDemo(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const message: LandingCopy['demo']['message'] = copy.demo.message;
    const text: string = [
      message.greeting,
      `${message.name}: ${form.get('name')}`,
      `${message.garage}: ${form.get('garage') || '-'}`,
      `${message.phone}: ${form.get('phone')}`,
    ].join('\n');
    window.open(whatsappUrl(text), '_blank', 'noopener');
  }

  return (
    <div className={styles.page} lang={lang} {...accessibilityAttributes(accessibility)}>
      <a href="#main" className={styles.skipLink}>{copy.accessibility.skipToContent}</a>

      <header className={styles.nav}>
        <div className={styles.container}>
          <a href="#top" className={styles.brand}>
            <img src="/marketing/images/logo.webp" alt="" width="44" height="44" />
            <span>Garagiox</span>
          </a>
          <nav aria-label={copy.nav.label} className={styles.navLinks}>
            {SECTIONS.map((id: Section) => <a key={id} href={`#${id}`}>{copy.nav.links[id]}</a>)}
          </nav>
          <div className={styles.navActions}>
            <a href={LANDING_PATHS[other]} lang={other} hrefLang={other} className={styles.login}>
              {copy.nav.switchLang}
            </a>
            {/* The app itself: the login form, or the board for someone already signed in. */}
            <a href="/" className={styles.login}>{copy.nav.login}</a>
            <a href="#demo" className={styles.btnPrimary}>{copy.nav.demo}</a>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        {/**
          * The first screen carries only the name, so it reads at a glance.
          * The explanation and the buttons follow in the next section.
          */}
        <section id="top" className={styles.hero}>
          <h1>{copy.hero.title[0]}<span className={styles.heroTagline}>{copy.hero.title[1]}</span></h1>
        </section>

        <section id="intro" className={`${styles.section} ${styles.tinted}`}>
          <div className={`${styles.container} ${styles.intro}`}>
            <div className={styles.introCopy}>
              <h2>{copy.intro.title}</h2>
              <p className={styles.introLead}>{copy.intro.lead}</p>
              <div className={styles.ctaRow}>
                <a href="#demo" className={`${styles.btnPrimary} ${styles.btnLarge}`}>{copy.intro.demo}</a>
                <a href="#screens" className={`${styles.btnGhost} ${styles.btnLarge}`}>{copy.intro.screens}</a>
              </div>
            </div>

            <div className={styles.introVisual}>
              <div className={styles.browser}>
                <div className={styles.browserBar} aria-hidden="true"><span /><span /><span /></div>
                <ZoomableImage
                  image={screenshot('shot-board', copy.intro.boardAlt, DESKTOP_SIZE)}
                  openLabel={copy.zoom.open}
                  onOpen={setZoomedImage}
                  isLazy={false}
                />
              </div>
              <div className={`${styles.phone} ${styles.introPhone}`}>
                <ZoomableImage
                  image={screenshot('phone-works', copy.intro.phoneAlt, PHONE_SIZE)}
                  openLabel={copy.zoom.open}
                  onOpen={setZoomedImage}
                  isLazy={false}
                />
              </div>
            </div>
          </div>

          <div className={styles.container}>
            <ul className={styles.highlights}>
              {copy.intro.highlights.map((highlight: { title: string; body?: string }) => (
                <li key={highlight.title}>
                  <span>
                    {highlight.body
                      ? <><strong>{highlight.title}</strong> – {highlight.body}</>
                      : highlight.title}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="features" className={styles.section}>
          <div className={styles.container}>
            <SectionHead eyebrow={copy.features.eyebrow} title={copy.features.title} lead={copy.features.lead} />
            <div className={styles.grid}>
              {copy.features.items.map((feature: TitledText, index: number) => (
                <article key={feature.title} className={styles.feature}>
                  <span className={styles.featureIcon}>{FEATURE_ICONS[index]}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className={`${styles.section} ${styles.tinted}`}>
          <div className={styles.container}>
            <SectionHead eyebrow={copy.steps.eyebrow} title={copy.steps.title} />
            <ol className={styles.grid}>
              {copy.steps.items.map((step: TitledText, index: number) => (
                <li key={step.title} className={styles.step}>
                  <span className={styles.stepNo} aria-hidden="true">{index + 1}</span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="screens" className={styles.section}>
          <div className={styles.container}>
            <SectionHead eyebrow={copy.screens.eyebrow} title={copy.screens.title} lead={copy.screens.lead} />
            <div className={styles.screens}>
              <figure>
                <ZoomableImage
                  image={screenshot('tablet', copy.screens.tablet.alt, TABLET_SIZE)}
                  openLabel={copy.zoom.open}
                  onOpen={setZoomedImage}
                  imageClassName={styles.tabletShot}
                />
                <figcaption>
                  <strong>{copy.screens.tablet.title}</strong>
                  <span>{copy.screens.tablet.body}</span>
                </figcaption>
              </figure>
            {([['phone-photos', copy.screens.photos], ['phone-diary', copy.screens.diary]] as const).map(([shot, screen]) => (
                <figure key={shot}>
                  <div className={styles.phone}>
                    <ZoomableImage
                      image={screenshot(shot, screen.alt, PHONE_SIZE)}
                      openLabel={copy.zoom.open}
                      onOpen={setZoomedImage}
                    />
                  </div>
                  <figcaption>
                    <strong>{screen.title}</strong>
                    <span>{screen.body}</span>
                  </figcaption>
                </figure>
              ))}
            </div>

            {/**
              * The desktop screens. The images load only when the visitor scrolls near them.
              */}
            <div className={styles.gallery}>
              {copy.screens.gallery.map((shot: GalleryShot) => (
                <figure key={shot.image}>
                  <ZoomableImage
                    image={screenshot(shot.image, shot.alt, DESKTOP_SIZE)}
                    openLabel={copy.zoom.open}
                    onOpen={setZoomedImage}
                    imageClassName={styles.desktopShot}
                  />
                  <figcaption>
                    <strong>{shot.title}</strong>
                    <span>{shot.body}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.tinted}`}>
          <div className={styles.container}>
            <SectionHead eyebrow={copy.reasons.eyebrow} title={copy.reasons.title} />
            <div className={styles.grid}>
              {copy.reasons.items.map((reason: TitledText) => (
                <div key={reason.title} className={styles.reason}>
                  <h3>{reason.title}</h3>
                  <p>{reason.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className={styles.section}>
          <div className={`${styles.container} ${styles.faq}`}>
            <SectionHead eyebrow={copy.faq.eyebrow} title={copy.faq.title} />
            {copy.faq.items.map((item: { q: string; a: string }) => (
              <details key={item.q} className={styles.faqItem}>
                <summary><h3>{item.q}</h3></summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="demo" className={`${styles.section} ${styles.dark}`}>
          <div className={`${styles.container} ${styles.demo}`}>
            <div className={styles.demoCopy}>
              <h2>{copy.demo.title}</h2>
              <p>{copy.demo.lead}</p>
              <a href={whatsappUrl()} target="_blank" rel="noopener noreferrer" className={styles.btnOutline}>
                {copy.demo.whatsapp}
              </a>
            </div>
            <form className={styles.form} onSubmit={requestDemo}>
              <label>{copy.demo.name}<input name="name" required autoComplete="name" /></label>
              <label>{copy.demo.garage}<input name="garage" autoComplete="organization" /></label>
              <label>{copy.demo.phone}<input name="phone" type="tel" required autoComplete="tel" dir="ltr" /></label>
              <button type="submit" className={`${styles.btnPrimary} ${styles.btnLarge}`}>{copy.demo.submit}</button>
            </form>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <div className={styles.brand}>
            <img src="/marketing/images/logo.webp" alt="" width="36" height="36" loading="lazy" />
            <span>Garagiox</span>
          </div>
          <div className={styles.footerLinks}>
            {CONTACT.phone && <a href={`tel:${CONTACT.phone}`} dir="ltr">{CONTACT.phone}</a>}
            {CONTACT.email && <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>}
            <a href="/privacy.html">{copy.footer.privacy}</a>
            <a href="/terms.html">{copy.footer.terms}</a>
            <a href={copy.accessibility.statementUrl}>{copy.accessibility.statement}</a>
          </div>
          <span>© {new Date().getFullYear()} Garagiox. {copy.footer.rights}</span>
          {/**
            * The store buttons come last, so they stand at the far left of the row.
            */}
          <StoreBadges label={copy.footer.apps} />
        </div>
        <div className={`${styles.container} ${styles.poweredBy}`} dir="ltr">
          <a href={AGENCY_URL} target="_blank" rel="noopener">Powered by Tsityat AI AGENCY</a>
        </div>
      </footer>

      {zoomedImage && (
        <ImageLightbox image={zoomedImage} closeLabel={copy.zoom.close} onClose={closeZoom} />
      )}

      <AccessibilityMenu copy={copy.accessibility} settings={accessibility} onChange={setAccessibility} />
    </div>
  );
}

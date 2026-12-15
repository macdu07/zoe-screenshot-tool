/**
 * Advanced Scroll & Animation Preparation Engine
 * Ensures scroll-triggered entrance animations (AOS, WOW, Framer Motion, GSAP, Webflow, Tailwind, IntersectionObserver)
 * and lazy-loaded assets are fully triggered, animated, and locked into their visible state.
 */
export async function preparePageForCapture(page, options = {}) {
  const { fullPage = true, delay = 0, waitAnimations = true } = options;

  // 1. Wait for web fonts to load
  try {
    await page.evaluate(() => document.fonts ? document.fonts.ready : Promise.resolve());
  } catch {}

  if (fullPage || waitAnimations) {
    // 2. Perform progressive sweep scroll to trigger IntersectionObservers & lazy loads
    await page.evaluate(async () => {
      const getScrollHeight = () => Math.max(
        document.body.scrollHeight,
        document.documentElement.scrollHeight,
        document.body.offsetHeight,
        document.documentElement.offsetHeight,
        document.body.clientHeight,
        document.documentElement.clientHeight
      );

      const viewportHeight = window.innerHeight || 800;
      let currentPosition = 0;
      const maxScrollHeight = getScrollHeight();
      const stepDistance = Math.max(Math.floor(viewportHeight * 0.75), 300);

      // Scroll step-by-step to bottom
      while (currentPosition < maxScrollHeight) {
        currentPosition += stepDistance;
        window.scrollTo(0, currentPosition);
        window.dispatchEvent(new Event('scroll', { bubbles: true }));
        window.dispatchEvent(new Event('resize', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 80));
      }

      // Final scroll to absolute bottom
      window.scrollTo(0, getScrollHeight());
      window.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
    });

    // 3. Force-reveal and lock entrance animation elements, text splitters, and un-blur all staggered words
    await page.evaluate(() => {
      // (a) Trigger common animation libraries
      // AOS (Animate on Scroll)
      document.querySelectorAll('[data-aos]').forEach((el) => {
        el.classList.add('aos-animate');
        el.style.opacity = '1';
        el.style.transform = 'none';
        el.style.visibility = 'visible';
        el.style.filter = 'none';
      });

      // WOW.js / ScrollReveal
      document.querySelectorAll('.wow, .animated, [data-sr-id]').forEach((el) => {
        el.style.visibility = 'visible';
        el.style.opacity = '1';
        el.style.transform = 'none';
        el.style.filter = 'none';
      });

      // Sal.js
      document.querySelectorAll('[data-sal]').forEach((el) => {
        el.classList.add('sal-animate');
        el.style.opacity = '1';
        el.style.filter = 'none';
      });

      // Custom in-view / revealed / animate-on-scroll classes
      document.querySelectorAll('.animate-on-scroll, .scroll-trigger, .in-view, .revealed, .is-visible, .fade-in').forEach((el) => {
        el.classList.add('in-view', 'revealed', 'is-visible', 'active', 'aos-animate');
        el.style.opacity = '1';
        el.style.transform = 'none';
        el.style.visibility = 'visible';
        el.style.filter = 'none';
      });

      // (b) Advance GSAP Timelines and ScrollTriggers to 100% completed state if present
      try {
        if (window.gsap && window.gsap.globalTimeline) {
          window.gsap.globalTimeline.progress(1);
        }
        if (window.ScrollTrigger && typeof window.ScrollTrigger.getAll === 'function') {
          window.ScrollTrigger.getAll().forEach((st) => {
            try {
              if (typeof st.progress === 'function') {
                st.progress(1);
              }
            } catch (e) {}
          });
        }
      } catch (e) {}

      // (c) Un-blur and reveal all staggered text spans (SplitText, SplitType, Framer Motion, Webflow text reveals)
      const textTargets = document.querySelectorAll(`
        h1, h2, h3, h4, h5, h6, p, blockquote,
        h1 *, h2 *, h3 *, h4 *, h5 *, h6 *, p *,
        .word, .char, .line, .letter,
        [data-char], [data-word], [data-line],
        [class*="char"], [class*="word"], [class*="split"], [class*="letter"],
        [data-split], [data-splitting], .split-item, .splitting,
        span[style*="opacity"], span[style*="blur"], span[style*="filter"], span[style*="transform"],
        div[style*="opacity"], div[style*="blur"], div[style*="filter"]
      `);

      textTargets.forEach((el) => {
        // Strip any blur filter
        if (el.style.filter && el.style.filter.includes('blur')) {
          el.style.filter = 'none';
        }
        // Force full opacity on text
        if (el.style.opacity && parseFloat(el.style.opacity) < 1) {
          el.style.opacity = '1';
        }
        // Clear transforms that might be halfway through sliding in
        if (el.style.transform && (el.style.transform.includes('translate') || el.style.transform.includes('matrix'))) {
          el.style.transform = 'none';
        }
        // Remove clip-path text reveals
        if (el.style.clipPath) {
          el.style.clipPath = 'none';
        }
      });

      // (d) Force lazy-loaded images & iframes to resolve
      document.querySelectorAll('img[data-src], img[data-srcset], img[loading="lazy"]').forEach((img) => {
        if (img.dataset.src && !img.src) {
          img.src = img.dataset.src;
        }
        if (img.dataset.srcset && !img.srcset) {
          img.srcset = img.dataset.srcset;
        }
        img.loading = 'eager';
        if (img.decode) {
          img.decode().catch(() => {});
        }
      });

      // (e) Fast-forward active Web Animations API instances to completed state
      if (typeof document.getAnimations === 'function') {
        try {
          document.getAnimations().forEach((anim) => {
            try {
              if (anim.finish) {
                anim.finish();
              }
            } catch (e) {
              // Ignore infinite looping animations that cannot be finished
            }
          });
        } catch (e) {}
      }

      // (f) Scroll back to top
      window.scrollTo(0, 0);
      window.dispatchEvent(new Event('scroll', { bubbles: true }));
    });

    // 4. Inject global CSS override to ensure all animated elements and text remain 100% sharp and visible
    await page.addStyleTag({
      content: `
        /* Force entrance animated elements and text to stay sharp, un-blurred, and 100% visible */
        [data-aos], [data-sal], .wow, .animate-on-scroll, .fade-in, .scroll-reveal,
        h1, h2, h3, h4, h5, h6, p,
        h1 *, h2 *, h3 *, h4 *, h5 *, h6 *, p *,
        .word, .char, .line, .letter,
        [data-char], [data-word], [data-line],
        [class*="char"], [class*="word"], [class*="split"], [class*="letter"],
        [data-split], [data-splitting], .split-item, .splitting {
          filter: none !important;
          opacity: 1 !important;
          visibility: visible !important;
          transform: none !important;
          clip-path: none !important;
          -webkit-mask: none !important;
          mask: none !important;
          transition-delay: 0s !important;
          animation-delay: 0s !important;
          animation-duration: 0.001s !important;
          transition-duration: 0.001s !important;
        }

        /* Disable sticky/fixed headers from covering entire page during full capture if needed */
        html {
          scroll-behavior: auto !important;
        }
      `
    }).catch(() => {});

    // Stabilization pause for paint cycle
    await new Promise((r) => setTimeout(r, 600));
  }

  // 5. Additional user-configured delay
  if (delay > 0) {
    await new Promise((r) => setTimeout(r, delay));
  }
}

/**
 * Inject style to hide cookie banners, modals, and sticky ads
 */
export const BANNER_KILLER_CSS = `
  /* Common Cookie Consent and GDPR Banners */
  #onetrust-consent-sdk,
  #onetrust-banner-sdk,
  .onetrust-pc-dark,
  #CybotCookiebotDialog,
  #CybotCookiebotDialogBodyUnderlay,
  .cc-banner,
  .cc-window,
  .cookie-banner,
  .cookie-consent,
  .cookie-notice,
  #cookie-law-info-bar,
  #cookie-law-info-again,
  .qc-cmp-ui-container,
  .qc-cmp2-container,
  .gdpr-banner,
  .gdpr-consent,
  [id*="cookie-notice"],
  [id*="cookie-consent"],
  [class*="cookie-notice"],
  [class*="cookie-consent"],
  [id*="sp_message_container"],
  [id*="usercentrics-root"],
  #cmpbox,
  #cmpbox2,
  .app-cookie-banner,
  .evidon-banner,
  .optanon-alert-box-wrapper,
  /* Common Newsletter / Popup Overlays */
  .ReactModalPortal,
  .modal-backdrop,
  div[class*="overlay"][class*="backdrop"],
  /* Hide standard scrollbars for clean render */
  ::-webkit-scrollbar {
    display: none !important;
  }
`;


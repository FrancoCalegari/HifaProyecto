import { ctx, renderActiveTab } from './shell/router.js';
import { bootstrap, initAuth, setSessionRouter } from './shell/session.js';
import { initDialogs } from './shell/dialogs.js';
import { initEvents } from './shell/events.js';
import { initAdmin, isAdminRoute, renderAdminView } from './shell/admin.js';
import { initScreenshotsShowcase } from './shell/screenshots.js';
import { initErrorCapture, initGlobalBugReportModal } from './features/feedback.js';

document.addEventListener('DOMContentLoaded', () => {
  initErrorCapture();
  setSessionRouter({ renderActiveTab });
  initDialogs(ctx);
  initAuth();
  initScreenshotsShowcase();
  initGlobalBugReportModal();
  initEvents(ctx);
  initAdmin(ctx);
  if (isAdminRoute()) {
    renderAdminView();
  } else {
    bootstrap();
  }
});


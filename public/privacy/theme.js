// The theme chosen in the app, dark unless it is light. Loaded in the head, so
// that the page does not first show up in the other one.
try {
  document.documentElement.classList.toggle('dark', localStorage.getItem('app-theme') !== 'light');
} catch {
  // Storage is blocked. The app is dark then, too.
  document.documentElement.classList.add('dark');
}

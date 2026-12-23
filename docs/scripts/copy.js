// "Copy address" on the calendar pages. The button is hidden without JavaScript.
for (const button of document.querySelectorAll('[data-copy]')) {
  const status = button.parentElement.querySelector('[role="status"]');
  button.hidden = false;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      status.textContent = button.dataset.copied;
    } catch {
      status.textContent = button.dataset.copy; // no clipboard access: show it, to copy by hand
    }
  });
}

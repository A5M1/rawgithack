export const copy = async (value, button, delay = 1000) => {
  try {
    await navigator.clipboard.writeText(value);
    const label = button.textContent;
    button.textContent = 'copied!';
    setTimeout(() => { button.textContent = label; }, delay);
    return true;
  } catch {
    return false;
  }
};
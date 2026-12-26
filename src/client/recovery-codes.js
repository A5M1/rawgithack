import { copy } from './shared/clipboard.js';
import { downloadFile } from './shared/download.js';

const codesEl = document.getElementById('recovery-codes');
const copyButton = document.getElementById('copy-codes');
const downloadButton = document.getElementById('download-codes');

const codesText = () => codesEl.textContent.trim();

copyButton.addEventListener('click', async () => {
  const copied = await copy(codesText(), copyButton, 1200);
  if (!copied) codesEl.focus();
});

downloadButton.addEventListener('click', () => {
  downloadFile(codesText() + '\n', 'recovery-codes.txt', 'text/plain');
});
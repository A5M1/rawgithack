import path from 'node:path';
import { renderTemplate } from './ssi.js';

export const WEB_ROOT = process.env.GITHACK_WEB_ROOT
  || path.join(process.cwd(), 'web');

export async function render(webRoot, template, vars) {
  return renderTemplate(webRoot, template, vars);
}

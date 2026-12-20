import { render } from 'preact';
import { html } from './ui/html.js';
import { App } from './ui/app.js';

render(html`<${App} />`, document.getElementById('app'));

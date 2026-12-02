import { ballSize } from './dock-layout.js';

export const dockBallStyle = `
  .ball { display: grid; place-items: center; position: relative; width: ${ballSize}px; height: ${ballSize}px;
    box-sizing: border-box; padding: 0; border-radius: 50%; color: #f1fff7;
    background: radial-gradient(ellipse at 36% 15%, #518f76, #1d503f 56%, #14382e);
    border: 1px solid #a3c9b7; box-shadow: 0 5px 16px #1a372b55, inset 0 1px 1px #ffffff4d;
    cursor: grab; touch-action: none; user-select: none; -webkit-tap-highlight-color: transparent; }
  .ball:hover { box-shadow: 0 5px 16px #1a372b55, 0 0 0 4px #6ac3a33d, inset 0 1px 1px #ffffff4d; }
  .ball.dragging { cursor: grabbing; }
  .ball:focus-visible { outline: 2px solid #1d684f; outline-offset: 3px; }
  @media (prefers-reduced-motion: no-preference) {
    .ball { transition: box-shadow 140ms, scale 150ms cubic-bezier(.2,.8,.2,1); }
    .ball:active { scale: .92; }
    .ball.dragging { scale: 1.06; }
  }
`;

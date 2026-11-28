/**
 * WACRM WhatsApp Chat Widget
 *
 * Embed on any website with:
 * <script src="https://your-domain.com/widget/wacrm-widget.js"
 *   data-phone="919876543210"
 *   data-message="Hi, I'm interested in your properties!"
 *   data-brand="Chennai Premium Properties"
 *   data-welcome="Hello! 👋 How can we help you today?"
 *   data-position="right"
 *   data-color="#25D366">
 * </script>
 */
(function () {
  "use strict";

  const script = document.currentScript;
  const phone = script.getAttribute("data-phone") || "";
  const defaultMsg = script.getAttribute("data-message") || "Hi, I need help!";
  const brand = script.getAttribute("data-brand") || "Chat with us";
  const welcome = script.getAttribute("data-welcome") || "Hello! 👋 How can we help you today?";
  const position = script.getAttribute("data-position") || "right";
  const color = script.getAttribute("data-color") || "#25D366";
  const avatar = script.getAttribute("data-avatar") || "";
  const delay = parseInt(script.getAttribute("data-delay") || "3000", 10);

  if (!phone) {
    console.warn("[WACRM Widget] data-phone is required.");
    return;
  }

  // ── Styles ──
  const css = document.createElement("style");
  css.textContent = `
    #wacrm-widget-wrap {
      position: fixed;
      bottom: 24px;
      ${position}: 24px;
      z-index: 99999;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }

    /* ── Floating Button ── */
    #wacrm-fab {
      width: 60px;
      height: 60px;
      border-radius: 50%;
      background: ${color};
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
      transition: transform 0.2s, box-shadow 0.2s;
      position: relative;
    }
    #wacrm-fab:hover {
      transform: scale(1.08);
      box-shadow: 0 6px 20px rgba(0,0,0,0.3);
    }
    #wacrm-fab svg {
      width: 32px;
      height: 32px;
      fill: #fff;
    }
    #wacrm-fab .wacrm-badge {
      position: absolute;
      top: -2px;
      right: -2px;
      width: 18px;
      height: 18px;
      background: #ef4444;
      border-radius: 50%;
      border: 2px solid #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: 700;
      color: #fff;
    }

    /* ── Tooltip ── */
    #wacrm-tooltip {
      position: absolute;
      bottom: 72px;
      ${position}: 0;
      background: #fff;
      color: #1a1a1a;
      padding: 10px 16px;
      border-radius: 12px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.15);
      font-size: 14px;
      white-space: nowrap;
      opacity: 0;
      transform: translateY(8px);
      transition: opacity 0.3s, transform 0.3s;
      pointer-events: none;
    }
    #wacrm-tooltip.show {
      opacity: 1;
      transform: translateY(0);
    }
    #wacrm-tooltip::after {
      content: '';
      position: absolute;
      bottom: -6px;
      ${position}: 24px;
      width: 12px;
      height: 12px;
      background: #fff;
      transform: rotate(45deg);
      box-shadow: 2px 2px 4px rgba(0,0,0,0.08);
    }

    /* ── Chat Popup ── */
    #wacrm-popup {
      position: absolute;
      bottom: 72px;
      ${position}: 0;
      width: 340px;
      background: #fff;
      border-radius: 16px;
      box-shadow: 0 8px 30px rgba(0,0,0,0.2);
      overflow: hidden;
      opacity: 0;
      transform: translateY(16px) scale(0.95);
      transition: opacity 0.25s, transform 0.25s;
      pointer-events: none;
    }
    #wacrm-popup.open {
      opacity: 1;
      transform: translateY(0) scale(1);
      pointer-events: auto;
    }

    /* Header */
    #wacrm-popup-header {
      background: ${color};
      color: #fff;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    #wacrm-popup-header .wacrm-avatar {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      background: rgba(255,255,255,0.2);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
    }
    #wacrm-popup-header .wacrm-avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    #wacrm-popup-header .wacrm-avatar svg {
      width: 24px;
      height: 24px;
      fill: #fff;
    }
    #wacrm-popup-header .wacrm-info h4 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
    }
    #wacrm-popup-header .wacrm-info p {
      margin: 2px 0 0;
      font-size: 12px;
      opacity: 0.85;
    }
    #wacrm-popup-close {
      margin-left: auto;
      background: none;
      border: none;
      color: #fff;
      cursor: pointer;
      font-size: 20px;
      padding: 4px;
      opacity: 0.8;
    }
    #wacrm-popup-close:hover { opacity: 1; }

    /* Body */
    #wacrm-popup-body {
      padding: 20px;
      background: #e5ddd5;
      min-height: 120px;
    }
    .wacrm-bubble {
      background: #fff;
      padding: 10px 14px;
      border-radius: 0 12px 12px 12px;
      font-size: 14px;
      line-height: 1.5;
      color: #1a1a1a;
      box-shadow: 0 1px 2px rgba(0,0,0,0.1);
      max-width: 85%;
      position: relative;
    }
    .wacrm-bubble .wacrm-time {
      font-size: 11px;
      color: #999;
      margin-top: 4px;
      text-align: right;
    }

    /* Footer */
    #wacrm-popup-footer {
      padding: 12px 16px;
      background: #fff;
      border-top: 1px solid #eee;
    }
    #wacrm-popup-footer form {
      display: flex;
      gap: 8px;
    }
    #wacrm-popup-footer input {
      flex: 1;
      padding: 10px 14px;
      border: 1px solid #ddd;
      border-radius: 24px;
      font-size: 14px;
      outline: none;
    }
    #wacrm-popup-footer input:focus {
      border-color: ${color};
    }
    #wacrm-popup-footer button {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      background: ${color};
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    #wacrm-popup-footer button svg {
      width: 20px;
      height: 20px;
      fill: #fff;
    }

    /* ── Quick Replies ── */
    .wacrm-quick-replies {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 12px;
    }
    .wacrm-quick-btn {
      background: #fff;
      border: 1px solid ${color};
      color: ${color};
      padding: 6px 12px;
      border-radius: 16px;
      font-size: 13px;
      cursor: pointer;
      transition: background 0.15s, color 0.15s;
    }
    .wacrm-quick-btn:hover {
      background: ${color};
      color: #fff;
    }

    /* Powered by */
    .wacrm-powered {
      text-align: center;
      padding: 6px;
      font-size: 11px;
      color: #999;
      background: #fff;
    }

    @media (max-width: 480px) {
      #wacrm-popup {
        width: calc(100vw - 32px);
        ${position}: -8px;
      }
    }
  `;
  document.head.appendChild(css);

  // ── WhatsApp SVG Icon ──
  const waSvg = `<svg viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>`;

  const sendSvg = `<svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>`;

  const personSvg = `<svg viewBox="0 0 24 24"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;

  // ── Quick replies (configurable via data attributes) ──
  const quickRepliesAttr = script.getAttribute("data-quick-replies");
  const quickReplies = quickRepliesAttr
    ? quickRepliesAttr.split("|").map((s) => s.trim())
    : ["Property Details", "Schedule Visit", "Price List", "Location Map"];

  // ── Build DOM ──
  const wrap = document.createElement("div");
  wrap.id = "wacrm-widget-wrap";

  const now = new Date();
  const timeStr = now.getHours().toString().padStart(2, "0") + ":" + now.getMinutes().toString().padStart(2, "0");

  wrap.innerHTML = `
    <div id="wacrm-tooltip">${welcome}</div>
    <div id="wacrm-popup">
      <div id="wacrm-popup-header">
        <div class="wacrm-avatar">
          ${avatar ? '<img src="' + avatar + '" alt="avatar">' : personSvg}
        </div>
        <div class="wacrm-info">
          <h4>${brand}</h4>
          <p>● Online | Typically replies instantly</p>
        </div>
        <button id="wacrm-popup-close" aria-label="Close">✕</button>
      </div>
      <div id="wacrm-popup-body">
        <div class="wacrm-bubble">
          ${welcome}
          <div class="wacrm-time">${timeStr}</div>
        </div>
        <div class="wacrm-quick-replies">
          ${quickReplies.map((q) => '<button class="wacrm-quick-btn">' + q + "</button>").join("")}
        </div>
      </div>
      <div id="wacrm-popup-footer">
        <form id="wacrm-form">
          <input type="text" id="wacrm-input" placeholder="Type a message..." value="${defaultMsg}" />
          <button type="submit" aria-label="Send">${sendSvg}</button>
        </form>
      </div>
      <div class="wacrm-powered">Powered by WACRM</div>
    </div>
    <button id="wacrm-fab" aria-label="Chat on WhatsApp">
      ${waSvg}
      <span class="wacrm-badge">1</span>
    </button>
  `;
  document.body.appendChild(wrap);

  // ── Behaviour ──
  const fab = document.getElementById("wacrm-fab");
  const popup = document.getElementById("wacrm-popup");
  const tooltip = document.getElementById("wacrm-tooltip");
  const closeBtn = document.getElementById("wacrm-popup-close");
  const form = document.getElementById("wacrm-form");
  const input = document.getElementById("wacrm-input");
  const badge = fab.querySelector(".wacrm-badge");
  let isOpen = false;

  function openChat() {
    isOpen = true;
    popup.classList.add("open");
    tooltip.classList.remove("show");
    badge.style.display = "none";
    input.focus();
  }

  function closeChat() {
    isOpen = false;
    popup.classList.remove("open");
  }

  function sendToWhatsApp(msg) {
    const encoded = encodeURIComponent(msg);
    const url = "https://wa.me/" + phone + "?text=" + encoded;
    window.open(url, "_blank");
    closeChat();
  }

  fab.addEventListener("click", function () {
    if (isOpen) closeChat();
    else openChat();
  });

  closeBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    closeChat();
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    const msg = input.value.trim();
    if (msg) sendToWhatsApp(msg);
  });

  // Quick reply buttons
  wrap.querySelectorAll(".wacrm-quick-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      sendToWhatsApp(btn.textContent);
    });
  });

  // Show tooltip after delay
  setTimeout(function () {
    if (!isOpen) {
      tooltip.classList.add("show");
      setTimeout(function () {
        tooltip.classList.remove("show");
      }, 5000);
    }
  }, delay);

  // Close on outside click
  document.addEventListener("click", function (e) {
    if (isOpen && !wrap.contains(e.target)) {
      closeChat();
    }
  });

  // Close on Escape
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && isOpen) closeChat();
  });
})();

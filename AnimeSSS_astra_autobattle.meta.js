// ==UserScript==
// @name         AnimeSSS — Астра · Автобой PvE
// @namespace    https://animesss.tv/
// @version      1.12.2
// @description  Автобой PvE и PvP. В командном бою передаёт роль и темп через Cloudflare. При первом входе на каждой версии отправляет в Discord ник, клуб, сайт, версию, IP, страну и User-Agent. Журнал и счёт PvP уходят в Cloudflare после боя.
// @homepageURL  https://github.com/Grizordin/Astra
// @supportURL   https://github.com/Grizordin/Astra/issues
// @updateURL    https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.meta.js
// @downloadURL  https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.user.js
// @match        https://animesss.tv/*
// @match        https://animesss.com/*
// @run-at       document-start
// @connect      animesss-astra-logs.inaricyn69.workers.dev
// @connect      raw.githubusercontent.com
// @connect      animesss-astra-team.inaricyn69.workers.dev
// @grant        GM_info
// @grant        GM_openInTab
// @grant        window.focus
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @noframes
// ==/UserScript==

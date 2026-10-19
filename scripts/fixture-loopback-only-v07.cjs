// TEST PROCESS ONLY. No production module imports this guard.
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
function hostOnly(value) {
  const text = String(value || 'localhost').toLowerCase();
  return text === 'localhost' || text === '127.0.0.1' || text === '::1' || text === '[::1]' || /^localhost:\d+$/.test(text) || /^127\.0\.0\.1:\d+$/.test(text) || /^\[::1\]:\d+$/.test(text);
}
function demandHost(value) {
  if (!hostOnly(value)) { const error = new Error('SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED'); error.code = 'SYNTHETIC_UI_EXTERNAL_NETWORK_BLOCKED'; throw error; }
}
function checkHttp(args) {
  for (const value of args) {
    if (typeof value === 'string' || value instanceof URL) demandHost(new URL(value).hostname);
    else if (value && typeof value === 'object') {
      if (value.hostname) demandHost(value.hostname);
      if (value.host) demandHost(value.host);
      if (value.socketPath) throw Error('SYNTHETIC_UI_HTTP_SOCKET_FORBIDDEN');
    }
  }
}
function checkSocket(args) {
  if (Array.isArray(args[0])) return checkSocket(args[0]);
  const first = args[0];
  if (first && typeof first === 'object') {
    if (first.path) {
      if (process.platform === 'win32' && !String(first.path).startsWith('\\\\.\\pipe\\')) throw Error('SYNTHETIC_UI_NONLOCAL_PIPE_FORBIDDEN');
      return;
    }
    demandHost(first.host || first.hostname || 'localhost'); return;
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) {
    if (process.platform === 'win32' && !first.startsWith('\\\\.\\pipe\\')) throw Error('SYNTHETIC_UI_NONLOCAL_PIPE_FORBIDDEN');
    return;
  }
  demandHost(typeof args[1] === 'string' ? args[1] : 'localhost');
}
function install() {
  const fetch = globalThis.fetch;
  globalThis.fetch = (input, init) => { demandHost(new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).hostname); return fetch(input, init); };
  for (const module of [http, https]) for (const name of ['request', 'get']) { const original = module[name]; module[name] = function (...args) {checkHttp(args); return original.apply(this, args);}; }
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {checkSocket(args); return connect.apply(this, args);};
  for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveTxt', 'resolveSrv', 'resolveNs', 'reverse']) {
    if (typeof dns[name] === 'function') {const original = dns[name]; dns[name] = function (host, ...args) {demandHost(host); return original.call(this, host, ...args);};}
    if (typeof dns.promises[name] === 'function') {const original = dns.promises[name]; dns.promises[name] = function (host, ...args) {demandHost(host); return original.call(this, host, ...args);};}
  }
}
module.exports = {hostOnly, checkHttp, checkSocket, install};
if (process.env.N2C_FIXTURE_LOOPBACK_ONLY === '1') install();

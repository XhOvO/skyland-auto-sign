#!/usr/bin/env node
/**
 * 一次性获取 QQ 官方机器人的 user_openid（私聊）/ group_openid（群聊）。
 *
 * 用法（需要 Node 22+，本项目环境是 v26，无需安装任何依赖）：
 *   node tools/qq_get_openid.mjs
 *   然后按提示粘贴 AppID / AppSecret；
 *   或者先设环境变量：$env:QQ_APPID="..."; $env:QQ_SECRET="..."; node tools/qq_get_openid.mjs
 *
 * 运行后机器人会上线（控制台里"离线"会变成"在线"），此时：
 *   私聊：用手机 QQ 搜索机器人名字 / 扫控制台的机器人二维码，加好友后随便发一句话；
 *   群聊：把机器人拉进一个群（你是群主或管理员）。
 * 脚本抓到 openid 后会自动给你发一条测试消息，确认整条链路通了，然后退出。
 */

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const API = 'https://api.sgroup.qq.com';
const TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken';

// GROUP_AND_C2C_EVENT = 1<<25（群聊/单聊消息），PUBLIC_GUILD_MESSAGES = 1<<30（频道消息）
const INTENTS = (1 << 25) | (1 << 30);

const rl = createInterface({ input: stdin, output: stdout });

async function ask(question, fallback = '') {
  if (fallback) return fallback;
  const answer = (await rl.question(question)).trim();
  return answer;
}

async function getToken(appId, secret) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId, clientSecret: secret }),
  });
  const data = await res.json();
  if (!data.access_token) {
    throw new Error(`获取 access_token 失败: ${JSON.stringify(data)}`);
  }
  console.log(`✅ access_token 已获取（${data.expires_in}s 后过期）`);
  return data.access_token;
}

async function getGateway(token) {
  const res = await fetch(`${API}/gateway/bot`, {
    headers: { Authorization: `QQBot ${token}` },
  });
  const data = await res.json();
  if (!data.url) {
    throw new Error(`获取网关地址失败: ${JSON.stringify(data)}`);
  }
  return data.url;
}

async function sendText(token, userOpenid, content) {
  const res = await fetch(`${API}/v2/users/${userOpenid}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `QQBot ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ content, msg_type: 0 }),
  });
  const data = await res.json();
  if (data.id) {
    console.log(`✅ 测试消息已发送，id=${data.id}`);
    return true;
  }
  console.error(`❌ 发送失败: ${JSON.stringify(data)}`);
  return false;
}

function describe(d) {
  if (d?.author) {
    const who = d.author.user_openid || d.author.id || d.author.member_openid;
    return { kind: 'c2c', openid: who, content: d.content };
  }
  if (d?.group_openid) {
    return { kind: 'group', openid: d.group_openid, content: d.content };
  }
  return null;
}

const appId = await ask('AppID: ', process.env.QQ_APPID || '');
const secret = await ask('AppSecret: ', process.env.QQ_SECRET || '');
if (!appId || !secret) {
  console.error('缺少 AppID / AppSecret（QQ 开放平台 → 你的机器人 → 开发设置）');
  process.exit(1);
}

const token = await getToken(appId, secret);
const gateway = await getGateway(token);
console.log(`🔌 连接网关 ${gateway}`);

const ws = new WebSocket(gateway);
let heartbeat = null;
let lastSeq = null;
let found = false;

const waitSeconds = Number(process.env.QQ_WAIT_SECONDS || 300);
const timer = setTimeout(() => {
  console.error(`\n⌛ ${waitSeconds} 秒内没收到消息事件，退出。请确认机器人已上线、已加好友、且控制台已开启对应事件订阅。`);
  ws.close();
  process.exit(2);
}, waitSeconds * 1000);

ws.addEventListener('open', () => console.log('🔗 网关已连接，等待 Hello ...'));

ws.addEventListener('message', async (event) => {
  const payload = JSON.parse(event.data);
  if (payload.t == null) {
    // 非事件帧（心跳/握手）
    if (payload.op === 10) {
      const interval = payload.d.heartbeat_interval;
      ws.send(JSON.stringify({
        op: 2,
        d: {
          token: `QQBot ${token}`,
          intents: INTENTS,
          shard: [0, 1],
          properties: { $os: 'windows', $browser: 'tool', $device: 'tool' },
        },
      }));
      heartbeat = setInterval(() => {
        ws.send(JSON.stringify({ op: 1, d: lastSeq }));
      }, interval);
      console.log(`💓 已登录鉴权，心跳间隔 ${interval}ms`);
    }
    if (payload.op === 9) {
      console.error(`❌ 鉴权被拒绝（invalid session）：${JSON.stringify(payload.d)}`);
    }
    return;
  }
  lastSeq = payload.s ?? lastSeq;

  if (payload.t === 'READY') {
    const user = payload.d?.user ?? {};
    console.log(`🤖 机器人上线：${user.username ?? '(未知)'}（id=${user.id ?? '?'}）`);
    console.log('👉 现在去给机器人发一条消息（私聊）或把机器人拉进群。\n');
    return;
  }

  if (payload.t === 'C2C_MESSAGE_CREATE' || payload.t === 'GROUP_AT_MESSAGE_CREATE' || payload.t === 'GROUP_ADD_ROBOT') {
    const info = describe(payload.d);
    console.log(`📨 收到事件 ${payload.t}: ${JSON.stringify(payload.d)}`);
    if (!info || !info.openid) return;
    found = true;
    clearTimeout(timer);
    clearInterval(heartbeat);

    if (info.kind === 'c2c') {
      console.log(`\n✅ user_openid = ${info.openid}`);
      await sendText(token, info.openid, '✅ QQ 机器人推送已接通（来自 skyland-auto-sign 配置脚本）');
      console.log('\n把这一行加为仓库 Secret：QQ_OPENID = ' + info.openid);
    } else {
      console.log(`\n✅ group_openid = ${info.openid}`);
      console.log('\n把这一行加为仓库 Secret：QQ_GROUP_OPENID = ' + info.openid);
    }
    ws.close();
    process.exit(0);
  }
});

ws.addEventListener('error', (err) => {
  console.error('❌ WebSocket 错误：', err?.message ?? err);
});

ws.addEventListener('close', (event) => {
  if (!found) {
    console.error(`连接关闭 code=${event.code} reason=${event.reason || '(空)'}`);
    console.error('提示：4006/4007 为会话失效；4914 表示机器人已下架只能连沙箱；4915 表示已封禁。');
  }
  clearInterval(heartbeat);
  rl.close();
});

/**
 * US Broadcast Network & FCC Affiliate Callsign Matcher
 * Identifies NFL broadcast networks (NBC, CBS, FOX, ABC, ESPN, NFL Network, FS1, CW)
 * from channel names, EPG program titles, and local US OTA affiliate callsigns.
 */

// Major US OTA affiliate callsigns (matched on primary subchannels, e.g. X.1 or integer channel numbers)
const AFFILIATE_CALLSIGNS = {
  NBC: new Set([
    'WNBC', 'KNBC', 'WMAQ', 'WCAU', 'KXAS', 'WRC', 'WXIA', 'KPRC', 'WBTS', 'KNTV',
    'KPNX', 'KING', 'WFLA', 'KARE', 'WDIV', 'KUSA', 'WESH', 'WTVJ', 'WKYC', 'KCRA',
    'KGW', 'WCNC', 'KSDK', 'WRAL', 'WTHR', 'WSMV', 'KSL', 'WCMH', 'WLWT', 'WTMJ',
    'WPXI', 'WVIT', 'KSHB', 'KSNV', 'WOAI', 'WPTV', 'WAVY', 'WOOD', 'WVTM', 'WJAR',
    'KOB', 'KFOR', 'WGRZ', 'WMC', 'WGAL', 'WDSU', 'WYFF', 'WAVE', 'WTLV', 'KXAN',
    'WWBT', 'WNYT', 'KVOA', 'WBRE', 'WBIR', 'WDTN', 'KJRH', 'KARK', 'WLEX', 'KOAA',
    'KHQ', 'KTVB', 'WBBH', 'WSFA', 'WSTM', 'WHEC', 'WCSH', 'WWLP', 'WMTV', 'WGBA',
    'WHO', 'WOWT', 'KWQC', 'KSNW', 'KYTV', 'WREX', 'WEEK', 'WNDU', 'WPTZ', 'KTUU',
    'KHNL', 'KRNV', 'KGET', 'KSEE', 'KSBY', 'KMIR', 'KTSM', 'KCBD', 'WECT', 'WIS',
    'WCBD', 'WSAV', 'WITN', 'WXII', 'WSLS', 'WRCB', 'WCYB', 'WSAZ', 'WFMJ', 'WNWO',
    'WILX', 'WPBN', 'WEAU', 'KBJR', 'KTTC', 'KVLY', 'KFYR', 'KTIV', 'KARK', 'WALA'
  ]),
  CBS: new Set([
    'WCBS', 'KCBS', 'WBBM', 'KYW', 'KTVT', 'WUSA', 'WANF', 'WGCL', 'KHOU', 'WBZ',
    'KPIX', 'KPHO', 'KIRO', 'WTSP', 'WCCO', 'WWJ', 'KCNC', 'WKMG', 'WFOR', 'WOIO',
    'KOVR', 'KOIN', 'WBTV', 'KMOV', 'WNCN', 'WTTV', 'WTVF', 'KUTV', 'WBNS', 'WKRC',
    'WDJT', 'KDKA', 'WFSB', 'KCTV', 'KLAS', 'KENS', 'WPEC', 'WTKR', 'WWMT', 'WIAT',
    'WPRI', 'KRQE', 'KWTV', 'WIVB', 'WREG', 'WHP', 'WWL', 'WSPA', 'WLKY', 'WJAX',
    'KEYE', 'WTVR', 'WRGB', 'KOLD', 'WYOU', 'WVLT', 'WHIO', 'KOTV', 'KTHV', 'WKYT',
    'KKTV', 'KREM', 'KBOI', 'WINK', 'WAKA', 'WTVH', 'WROC', 'WGME', 'WSHM', 'WISC',
    'WFRV', 'KCCI', 'KMTV', 'WHBF', 'KWCH', 'KOLR', 'WIFR', 'WMBD', 'WSBT', 'WCAX',
    'KAUU', 'KGMB', 'KTVN', 'KBAK', 'KGPE', 'KCOY', 'KDBC', 'KLBK', 'WWAY', 'WLTX',
    'WCSC', 'WTOC', 'WNCT', 'WFMY', 'WDBJ', 'WDEF', 'WJHL', 'WOWK', 'WKBN', 'WTOL',
    'WLNS', 'WWTV', 'WKBT', 'KDLH', 'KIMT', 'KXJB', 'KXMB', 'KMEG'
  ]),
  FOX: new Set([
    'WNYW', 'KTTV', 'WFLD', 'WTXF', 'KDFW', 'WTTG', 'WAGA', 'KRIV', 'WFXT', 'KTVU',
    'KSAZ', 'KCPQ', 'WTVT', 'KMSP', 'WJBK', 'KDVR', 'WOFL', 'WSVN', 'WJW', 'KTXL',
    'KPTV', 'WJZY', 'KTVI', 'WRAZ', 'WXIN', 'WZTV', 'KSTU', 'WTTE', 'WSYX', 'WXIX',
    'WITI', 'WPGH', 'WTIC', 'WDAF', 'KVVU', 'KABB', 'WFLX', 'WVBT', 'WXMI', 'WBRC',
    'WNAC', 'KRQE', 'KOKH', 'WUTV', 'WHBQ', 'WPMT', 'WVUE', 'WHNS', 'WDRB', 'WFOX',
    'KTBC', 'WRLH', 'WXXA', 'KMSB', 'WOLF', 'WTNZ', 'WRGT', 'KOKI', 'KLRT', 'WDKY',
    'KXRM', 'KAYU', 'KNIN', 'WFTX', 'WCOV', 'WSYT', 'WUHF', 'WPFO', 'WMSN', 'WLUK',
    'KDSM', 'KPTM', 'KLJB', 'KSAS', 'KRBK', 'WQRF', 'WYZZ', 'WSJV', 'WFFF', 'KTBY',
    'KHON', 'KRXI', 'KBFX', 'KMPH', 'KKFX', 'KFOX', 'KJTV', 'WSFX', 'WACH', 'WTAT',
    'WTGS', 'WFXI', 'WGHP', 'WFXR', 'WTVC', 'WEMT', 'WVAH', 'WYFX', 'WUPW', 'WSYM',
    'WFQX', 'WLAX', 'KQDS', 'KXLT', 'KVRR', 'KFYR', 'KPTH'
  ]),
  ABC: new Set([
    'WABC', 'KABC', 'WLS', 'WPVI', 'WFAA', 'WJLA', 'WSB', 'KTRK', 'WCVB', 'KGO',
    'KNXV', 'KOMO', 'WFTS', 'KSTP', 'WXYZ', 'KMGH', 'WFTV', 'WPLG', 'WEWS', 'KXTV',
    'KATU', 'WSOC', 'KDNL', 'WTVD', 'WRTV', 'WKRN', 'KTVX', 'WSYX', 'WCPO', 'WISN',
    'WTAE', 'WTNH', 'KMBC', 'KTNV', 'KSAT', 'WPBF', 'WVEC', 'WZZM', 'WBMA', 'WLNE',
    'KOAT', 'KOCO', 'WKBW', 'WATN', 'WHTM', 'WGNO', 'WLOS', 'WHAS', 'WJXX', 'KVUE',
    'WRIC', 'WTEN', 'KGUN', 'WNEP', 'WATE', 'WKEF', 'KTUL', 'KATV', 'WTVQ', 'KRDO',
    'KXLY', 'KIVI', 'WZVN', 'WNCF', 'WSYR', 'WHAM', 'WMTW', 'WGGB', 'WKOW', 'WBAY',
    'WOI', 'KETV', 'WQAD', 'KAKE', 'KSPR', 'WTVO', 'WHOI', 'WBND', 'WVNY', 'KYUR',
    'KITV', 'KOLO', 'KERO', 'KFSN', 'KEYT', 'KVIA', 'KAMC', 'WWAY', 'WOLO', 'WCIV',
    'WJCL', 'WCTI', 'WXLV', 'WSET', 'WTVC', 'WJHL', 'WCHS', 'WYTV', 'WTVG', 'WLAJ',
    'WGTU', 'WXOW', 'WDIO', 'KAAL', 'WDAY', 'KBMY', 'KCAU'
  ])
};

// Known subchannel/multicast brands that should NEVER be mistaken for primary NBC/CBS/FOX/ABC
const SUBCHANNEL_IGNORE = /\b(cozi|metv|bounce|grit|laff|ion|court\s*tv|comet|charge|tbd|start\s*tv|dabl|gettv|get\s*tv|h&i|heroes|antennatv|antenna\s*tv|quest|true\s*crime|mystery|defy|buzzr|rewnd|rewind|qvc|hsn|shop|telemundo|univision|unimas|estrella|pbs|create|world|kids|fox\s*news|fox\s*business|fox\s*weather|cnbc|msnbc|nbcsn|nbc\s*lx|cbs\s*news|abc\s*news)\b/i;

function isPrimarySubchannel(channelNumber) {
  const num = String(channelNumber || '').trim();
  if (!num) return true;
  // Matches "4", "4.1", "4-1", "104.1", "04.1" — rejects "4.2", "4.3", "4-2", etc.
  if (/[.-](\d+)$/.test(num)) {
    const sub = Number(num.match(/[.-](\d+)$/)[1]);
    return sub === 1;
  }
  return true;
}

function detectCallsignNetwork(name) {
  // Extract candidate 3- or 4-letter US callsigns starting with W or K (before -HD, -DT, -TV, space, etc.)
  const upper = String(name || '').toUpperCase();
  const tokens = upper.match(/\b[WK][A-Z]{2,3}(?=[-\s/.]|$|HD|DT|TV|CD|LD|LP)/g) || [];
  for (const tok of tokens) {
    for (const [net, set] of Object.entries(AFFILIATE_CALLSIGNS)) {
      if (set.has(tok)) return net;
    }
  }
  return '';
}

function detectNetworkTag(name, currentProgram = '', channelNumber = '') {
  const nameStr = String(name || '');
  const progStr = String(currentProgram || '');
  const combined = `${nameStr} ${progStr}`;

  // Skip obvious non-sports/multicast subchannels or news spinoffs (e.g. CNBC, MSNBC, Fox News, Cozi)
  if (SUBCHANNEL_IGNORE.test(nameStr)) {
    return '';
  }

  // 1. Explicit network names in channel name or EPG (including WNBC, KNBC, NBC4, CBS2, FOX5, ABC7, March Madness & conference nets)
  if (/(?:^|[^a-z])cbssn|cbs\s*sports\s*net/i.test(combined)) return 'CBSSN';
  if (/(?:^|[^a-z])espn2(?:[^a-z0-9]|$)/i.test(combined)) return 'ESPN2';
  if (/(?:^|[^a-z])espnu(?:[^a-z0-9]|$)/i.test(combined)) return 'ESPNU';
  if (/(?:^|[^a-z])sec\s*net|secn(?:[^a-z]|$)/i.test(combined)) return 'SECN';
  if (/(?:^|[^a-z])acc\s*net|accn(?:[^a-z]|$)/i.test(combined)) return 'ACCN';
  if (/(?:^|[^a-z])(?:big\s*ten\s*net|btn)(?:[^a-z]|$)/i.test(combined)) return 'BTN';
  if (/(?:^|[^a-z])tnt(?:[^a-z]|$)/i.test(combined)) return 'TNT';
  if (/(?:^|[^a-z])tbs(?:[^a-z]|$)/i.test(combined)) return 'TBS';
  if (/(?:^|[^a-z])tru\s*tv(?:[^a-z]|$)/i.test(combined)) return 'truTV';
  if (/(?:^|[^a-z])fs2(?:[^a-z0-9]|$)/i.test(combined)) return 'FS2';
  if (/(?:^|[^a-z])fs1(?:[^a-z0-9]|$)/i.test(combined)) return 'FS1';
  if (/(?:^|[^a-z])(?:[wk]?nbc\d*|sunday\s+night\s+football)(?:[^a-z]|$)/i.test(combined)) return 'NBC';
  if (/(?:^|[^a-z])[wk]?cbs\d*(?:[^a-z]|$)/i.test(combined)) return 'CBS';
  if (/(?:^|[^a-z])fox\d*(?:[^a-z]|$)/i.test(combined) && !/\b(?:fs1|fs2|fox\s*news|fox\s*business|fox\s*weather)\b/i.test(combined)) return 'FOX';
  if (/(?:^|[^a-z])[wk]?abc\d*(?:[^a-z]|$)/i.test(combined)) return 'ABC';
  if (/(?:^|[^a-z])espn(?:\+)?(?:[^a-z0-9]|$)/i.test(combined)) return 'ESPN';
  if (/(?:^|[^a-z])nfl\s*(?:network|net|n)(?:[^a-z]|$)/i.test(combined)) return 'NFL Network';

  // 2. Local US OTA FCC affiliate callsign lookup (only on primary subchannels like X.1 to avoid X.2/X.3 multicasters)
  if (isPrimarySubchannel(channelNumber)) {
    const byCallsign = detectCallsignNetwork(nameStr);
    if (byCallsign) return byCallsign;
  }

  return '';
}

module.exports = {
  detectNetworkTag,
  detectCallsignNetwork,
  isPrimarySubchannel
};

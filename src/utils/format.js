export function formatWib(iso) {
  if (!iso) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(iso)) + ' WIB'
  );
}

export function formatShortTime(iso) {
  if (!iso) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(iso)) + ' WIB'
  );
}

export function getRemainingInfo(deadlineIso, nowMs = Date.now(), openedIso = null) {
  if (!deadlineIso) return { scheduled: false, expired: false, text: '-', minutesLeft: 60 };
  if (openedIso) {
    const openedMs = new Date(openedIso).getTime();
    if (!Number.isNaN(openedMs) && openedMs > nowMs) {
      const waitMs = openedMs - nowMs;
      const hrs = Math.floor(waitMs / 3600000);
      const mins = Math.floor((waitMs % 3600000) / 60000);
      const waitText = hrs > 0 ? `${hrs}j ${String(mins).padStart(2, '0')}m` : `${mins}m`;
      return {
        scheduled: true,
        expired: false,
        text: `Mulai ${formatShortTime(openedIso)}`,
        countdownText: `Aktif dlm ${waitText}`,
        minutesLeft: 60,
      };
    }
  }
  const diffMs = new Date(deadlineIso).getTime() - nowMs;
  if (diffMs <= 0) {
    const overdueMins = Math.max(1, Math.floor(Math.abs(diffMs) / 60000));
    return { scheduled: false, expired: true, text: `Terlewat +${overdueMins}m`, minutesLeft: 0 };
  }
  const mins = Math.floor(diffMs / 60000);
  const secs = Math.floor((diffMs % 60000) / 1000);
  return {
    scheduled: false,
    expired: false,
    text: `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}d`,
    minutesLeft: mins,
  };
}

export function formatTelegramPreviewText(text) {
  return String(text || '').replace(/\[([^\]\n]+)\]\(tg:\/\/user\?id=\d+\)/g, '@$1');
}

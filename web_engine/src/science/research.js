async function rdResearch(c, choices, packet) {
  if (!packet.researchAllowed) throw Error('Research sharing not authorized');
  if (typeof c.args.query !== 'string' || !c.args.query.trim() || c.args.query.length > 180 || c.evidenceIds.length) throw Error('Use a short non-sensitive topic without evidence IDs');
  const res = await fetch('/api/research', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    credentials: 'same-origin',
    body: JSON.stringify({
      query: c.args.query,
      consent: true
    })
  });
  if (!res.ok) throw Error('Literature search unavailable (HTTP ' + res.status + ')');
  return res.json();
}

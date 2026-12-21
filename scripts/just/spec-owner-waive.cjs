"use strict";

const { findParticipantByEmail } = require("./participants.cjs");

// Only a full declaration can carry an exception. Never accept login prefixes,
// prose quoting the marker, or the mere presence of the owner's name.
function parseOwnerSpecWaive(line, ownerEmail) {
  const owner = findParticipantByEmail(ownerEmail);
  if (!owner) return null;
  const declaration = line.toLowerCase().replace(/\s+/g, " ");
  const match = /^(?:- decision: )?spec waived by @?([a-z0-9_-]+)\.?$/.exec(declaration);
  if (match && match[1] === owner.login.toLowerCase()) return { login: owner.login };
  return null;
}

module.exports = { parseOwnerSpecWaive };

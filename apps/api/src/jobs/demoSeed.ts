import { randomBytes } from "crypto";
import { prisma } from "../clients.js";

export async function seedDemoData(demoUserId: string): Promise<string[]> {
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const daysFrom = (d: number) => new Date(now.getTime() + d * 86_400_000);
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
  // Backdated seed messages keep updatedAt = createdAt so the UI doesn't mark them "(edited)".
  const unedited = <T extends { createdAt: Date }>(rows: T[]) => rows.map((r) => ({ ...r, updatedAt: r.createdAt }));

  // Create 4 dummy users for this session (not real — deleted with session)
  // Use 12 hex chars from demoUserId (48 bits) to avoid username collisions.
  const suffix = demoUserId.replace(/-/g, "").slice(0, 12);
  const dummyProfiles = [
    { name: "Alex Kim",    username: `alex_${suffix}`,   email: `dummy-alex-${demoUserId}@gem-demo.internal` },
    { name: "Sam Rivera",  username: `sam_${suffix}`,    email: `dummy-sam-${demoUserId}@gem-demo.internal` },
    { name: "Jordan Lee",  username: `jordan_${suffix}`, email: `dummy-jordan-${demoUserId}@gem-demo.internal` },
    { name: "Casey Morgan",username: `casey_${suffix}`,  email: `dummy-casey-${demoUserId}@gem-demo.internal` },
  ];

  const dummyUsers = await Promise.all(
    dummyProfiles.map((p) =>
      prisma.user.create({
        data: { ...p, emailVerified: true, onboardingDone: true, passwordHash: "x" },
        select: { id: true, name: true },
      })
    )
  );
  const [alex, sam, jordan, casey] = dummyUsers;

  // ── Group 1: Weekend Hiking Club ──────────────────────────────────────────
  const hikeGroup = await prisma.group.create({
    data: {
      name: "Weekend Hiking Club",
      description: "We hike every weekend — all levels welcome. Bring snacks.",
      ownerId: demoUserId,
      inviteCode: randomBytes(6).toString("hex"),
      memberships: {
        create: [
          { userId: demoUserId, role: "owner",  status: "active" },
          { userId: alex.id,    role: "admin",  status: "active" },
          { userId: sam.id,     role: "member", status: "active" },
        ],
      },
      channels: {
        create: { name: "general", isInviteOnly: false },
      },
    },
    include: { channels: true },
  });

  const hikeChannel = hikeGroup.channels[0];

  const hikeEvent1 = await prisma.event.create({
    data: {
      groupId: hikeGroup.id,
      createdById: alex.id,
      title: "Sunset Peak Trail Run",
      details: "Meeting at the main trailhead. Bring water and sunscreen. Moderate difficulty, about 6 miles round trip.",
      dateTime: daysFrom(4),
      endsAt: new Date(daysFrom(4).getTime() + 3 * 3_600_000),
      location: "Sunset Peak Trailhead, Parking Lot B",
    },
  });
  const hikeEvent2 = await prisma.event.create({
    data: {
      groupId: hikeGroup.id,
      createdById: demoUserId,
      title: "Winter Summit Challenge",
      details: "Our annual winter hike. Layers required. This one is strenuous — plan for 5–6 hours.",
      dateTime: daysFrom(47),
      location: "Mount Ridgeline Summit, North Face",
    },
  });
  const hikeEvent3 = await prisma.event.create({
    data: {
      groupId: hikeGroup.id,
      createdById: sam.id,
      title: "Post-Hike BBQ",
      details: "Last month's hike wrap-up BBQ. Great weather, great people!",
      dateTime: daysAgo(8),
      endsAt: new Date(daysAgo(8).getTime() + 2 * 3_600_000),
      location: "Riverside Park Pavilion",
    },
  });

  // RSVPs for upcoming events
  await prisma.rSVP.createMany({
    data: [
      { eventId: hikeEvent1.id, userId: demoUserId, status: "yes" },
      { eventId: hikeEvent1.id, userId: alex.id,    status: "yes" },
      { eventId: hikeEvent1.id, userId: sam.id,     status: "maybe" },
      { eventId: hikeEvent2.id, userId: demoUserId, status: "yes" },
      { eventId: hikeEvent2.id, userId: alex.id,    status: "no" },
    ],
  });

  // Channel messages (back-dated for realism)
  await prisma.message.createMany({
    data: unedited([
      { channelId: hikeChannel.id, userId: alex.id,    content: "Hey everyone! Trail map for Saturday is posted in the event details 🗺️", createdAt: hoursAgo(18) },
      { channelId: hikeChannel.id, userId: sam.id,     content: "Will there be parking at Lot B or should we carpool?", createdAt: hoursAgo(17) },
      { channelId: hikeChannel.id, userId: alex.id,    content: "Lot B usually has plenty of space early morning. Let's aim for 7am?", createdAt: hoursAgo(16) },
      { channelId: hikeChannel.id, userId: demoUserId, content: "7am works for me. See everyone there!", createdAt: hoursAgo(15) },
    ]),
  });

  // ── Group 2: Movie Night Crew ──────────────────────────────────────────────
  const movieGroup = await prisma.group.create({
    data: {
      name: "Movie Night Crew",
      description: "Monthly movie nights + the occasional marathon. Popcorn mandatory.",
      ownerId: demoUserId,
      inviteCode: randomBytes(6).toString("hex"),
      memberships: {
        create: [
          { userId: demoUserId, role: "owner",  status: "active" },
          { userId: jordan.id,  role: "admin",  status: "active" },
          { userId: casey.id,   role: "member", status: "active" },
          { userId: alex.id,    role: "member", status: "active" },
        ],
      },
      channels: {
        create: { name: "general", isInviteOnly: false },
      },
    },
    include: { channels: true },
  });

  const movieChannel = movieGroup.channels[0];

  const movieEvent1 = await prisma.event.create({
    data: {
      groupId: movieGroup.id,
      createdById: jordan.id,
      title: "Marvel Marathon Night",
      details: "Starting with the original Iron Man and going as far as we can. Jordan is hosting — BYOB snacks.",
      dateTime: daysFrom(10),
      endsAt: new Date(daysFrom(10).getTime() + 6 * 3_600_000),
      location: "Jordan's Place",
      maxAttendees: 8,
    },
  });
  const movieEvent2 = await prisma.event.create({
    data: {
      groupId: movieGroup.id,
      createdById: demoUserId,
      title: "Classic Horror Double Feature",
      details: "Halloween vibes all year round. Two films TBD by vote in #general. Starts at 8pm sharp.",
      dateTime: daysFrom(23),
      location: "Casey's basement setup",
    },
  });

  await prisma.rSVP.createMany({
    data: [
      { eventId: movieEvent1.id, userId: demoUserId, status: "yes" },
      { eventId: movieEvent1.id, userId: jordan.id,  status: "yes" },
      { eventId: movieEvent1.id, userId: casey.id,   status: "yes" },
      { eventId: movieEvent1.id, userId: alex.id,    status: "maybe" },
      { eventId: movieEvent2.id, userId: demoUserId, status: "yes" },
      { eventId: movieEvent2.id, userId: casey.id,   status: "yes" },
    ],
  });

  await prisma.message.createMany({
    data: unedited([
      { channelId: movieChannel.id, userId: jordan.id,  content: "OK so the Marvel marathon: are we doing MCU release order or story chronological order?", createdAt: hoursAgo(30) },
      { channelId: movieChannel.id, userId: casey.id,   content: "Release order obviously 😤 that's how we experienced it", createdAt: hoursAgo(29) },
      { channelId: movieChannel.id, userId: alex.id,    content: "I vote chronological just to mess with everyone", createdAt: hoursAgo(28) },
      { channelId: movieChannel.id, userId: demoUserId, content: "Release order. Starting with Iron Man is non-negotiable.", createdAt: hoursAgo(27) },
      { channelId: movieChannel.id, userId: jordan.id,  content: "Release order wins. Iron Man it is 🦾", createdAt: hoursAgo(26) },
    ]),
  });

  // ── Group 3: Book Club ─────────────────────────────────────────────────────
  const bookGroup = await prisma.group.create({
    data: {
      name: "Book Club",
      description: "Monthly reads, big discussions. Currently working through sci-fi classics.",
      ownerId: demoUserId,
      inviteCode: randomBytes(6).toString("hex"),
      memberships: {
        create: [
          { userId: demoUserId, role: "owner",  status: "active" },
          { userId: sam.id,     role: "member", status: "active" },
          { userId: jordan.id,  role: "member", status: "active" },
        ],
      },
      channels: {
        create: [
          { name: "general",      isInviteOnly: false },
          { name: "current-read", isInviteOnly: false },
        ],
      },
    },
    include: { channels: true },
  });

  const bookGeneralChannel = bookGroup.channels.find((c) => c.name === "general")!;
  const bookReadChannel    = bookGroup.channels.find((c) => c.name === "current-read")!;

  const bookEvent1 = await prisma.event.create({
    data: {
      groupId: bookGroup.id,
      createdById: sam.id,
      title: "Monthly Discussion: Project Hail Mary",
      details: "Chapters 1–15 this session. Come with theories. Spoilers allowed — we all agreed to read ahead if we want!",
      dateTime: daysFrom(6),
      endsAt: new Date(daysFrom(6).getTime() + 90 * 60_000),
      location: "Sam's living room (or video call)",
    },
  });
  const bookEvent2 = await prisma.event.create({
    data: {
      groupId: bookGroup.id,
      createdById: demoUserId,
      title: "Next Month Vote — Pick Our Book",
      details: "Three candidates on the table: Dune, The Martian, or Blindsight. Vote in the channel before Friday.",
      dateTime: daysFrom(31),
    },
  });

  await prisma.rSVP.createMany({
    data: [
      { eventId: bookEvent1.id, userId: demoUserId, status: "yes" },
      { eventId: bookEvent1.id, userId: sam.id,     status: "yes" },
      { eventId: bookEvent1.id, userId: jordan.id,  status: "maybe" },
    ],
  });

  await prisma.message.createMany({
    data: unedited([
      { channelId: bookGeneralChannel.id, userId: sam.id,     content: "Just finished chapter 10 and I have SO many questions 🤯", createdAt: daysAgo(2) },
      { channelId: bookGeneralChannel.id, userId: jordan.id,  content: "Same, no spoilers from me but wow the reveal is wild", createdAt: daysAgo(2) },
      { channelId: bookGeneralChannel.id, userId: demoUserId, content: "I'm on chapter 12 — this might be my favorite book we've read", createdAt: daysAgo(1) },
      { channelId: bookReadChannel.id,    userId: sam.id,     content: "Theory: Rocky is the most interesting character in sci-fi in the last decade. Discuss.", createdAt: hoursAgo(5) },
      { channelId: bookReadChannel.id,    userId: jordan.id,  content: "100% agree. The communication chapters are brilliant.", createdAt: hoursAgo(4) },
      { channelId: bookReadChannel.id,    userId: demoUserId, content: "The way Weir builds their relationship is just chef's kiss", createdAt: hoursAgo(3) },
    ]),
  });

  // Ratings — pre-seed stars on every event so the rating widget is populated
  await prisma.eventRating.createMany({
    data: [
      { eventId: hikeEvent1.id,  userId: alex.id,    value: 4 },
      { eventId: hikeEvent1.id,  userId: sam.id,     value: 5 },
      { eventId: hikeEvent2.id,  userId: sam.id,     value: 4 },
      { eventId: hikeEvent2.id,  userId: alex.id,    value: 5 },
      { eventId: hikeEvent3.id,  userId: demoUserId, value: 5 },
      { eventId: hikeEvent3.id,  userId: alex.id,    value: 4 },
      { eventId: hikeEvent3.id,  userId: sam.id,     value: 4 },
      { eventId: movieEvent1.id, userId: jordan.id,  value: 5 },
      { eventId: movieEvent1.id, userId: casey.id,   value: 5 },
      { eventId: movieEvent1.id, userId: alex.id,    value: 4 },
      { eventId: movieEvent2.id, userId: casey.id,   value: 4 },
      { eventId: movieEvent2.id, userId: jordan.id,  value: 3 },
      { eventId: bookEvent1.id,  userId: sam.id,     value: 5 },
      { eventId: bookEvent1.id,  userId: jordan.id,  value: 4 },
      { eventId: bookEvent2.id,  userId: sam.id,     value: 3 },
      { eventId: bookEvent2.id,  userId: jordan.id,  value: 4 },
    ],
  });

  // Polls — one per group with votes from all relevant members
  const hikePoll = await prisma.poll.create({
    data: {
      groupId: hikeGroup.id,
      createdById: demoUserId,
      question: "Post-summit dinner — which spot works for everyone?",
      options: {
        create: [
          { order: 1, title: "Summit Brewery & Grill", description: "Great burgers, 5 min from the trailhead" },
          { order: 2, title: "Ridgeline Tacos",        description: "Fast, cheap, outdoor seating" },
          { order: 3, title: "Trailhead Diner",        description: "Quieter, good for big groups" },
        ],
      },
    },
    include: { options: true },
  });
  const [hOpt1, hOpt2, hOpt3] = hikePoll.options.sort((a, b) => a.order - b.order);

  const moviePoll = await prisma.poll.create({
    data: {
      groupId: movieGroup.id,
      createdById: jordan.id,
      question: "After the MCU marathon — what's our next theme night?",
      options: {
        create: [
          { order: 1, title: "Sci-Fi Classics" },
          { order: 2, title: "80s Action Marathon" },
          { order: 3, title: "Studio Ghibli Night" },
          { order: 4, title: "Horror Vault Picks" },
        ],
      },
    },
    include: { options: true },
  });
  const [mOpt1, mOpt2, mOpt3, mOpt4] = moviePoll.options.sort((a, b) => a.order - b.order);

  const bookPoll = await prisma.poll.create({
    data: {
      groupId: bookGroup.id,
      createdById: sam.id,
      question: "Next month's read — cast your vote by Friday",
      options: {
        create: [
          { order: 1, title: "Dune",        description: "Frank Herbert — the classic" },
          { order: 2, title: "The Martian", description: "Andy Weir — we loved Project Hail Mary" },
          { order: 3, title: "Blindsight",  description: "Peter Watts — hard sci-fi, not for the faint of heart" },
        ],
      },
    },
    include: { options: true },
  });
  const [bOpt1, bOpt2, bOpt3] = bookPoll.options.sort((a, b) => a.order - b.order);

  await prisma.pollVote.createMany({
    data: [
      // Hike poll
      { optionId: hOpt1.id, userId: alex.id,    answer: "yes"   },
      { optionId: hOpt1.id, userId: sam.id,     answer: "maybe" },
      { optionId: hOpt1.id, userId: demoUserId, answer: "yes"   },
      { optionId: hOpt2.id, userId: alex.id,    answer: "no"    },
      { optionId: hOpt2.id, userId: sam.id,     answer: "yes"   },
      { optionId: hOpt2.id, userId: demoUserId, answer: "maybe" },
      { optionId: hOpt3.id, userId: alex.id,    answer: "yes"   },
      { optionId: hOpt3.id, userId: sam.id,     answer: "no"    },
      { optionId: hOpt3.id, userId: demoUserId, answer: "no"    },
      // Movie poll
      { optionId: mOpt1.id, userId: jordan.id,  answer: "yes"   },
      { optionId: mOpt1.id, userId: casey.id,   answer: "maybe" },
      { optionId: mOpt1.id, userId: alex.id,    answer: "no"    },
      { optionId: mOpt1.id, userId: demoUserId, answer: "yes"   },
      { optionId: mOpt2.id, userId: jordan.id,  answer: "no"    },
      { optionId: mOpt2.id, userId: casey.id,   answer: "yes"   },
      { optionId: mOpt2.id, userId: alex.id,    answer: "yes"   },
      { optionId: mOpt2.id, userId: demoUserId, answer: "maybe" },
      { optionId: mOpt3.id, userId: jordan.id,  answer: "yes"   },
      { optionId: mOpt3.id, userId: casey.id,   answer: "no"    },
      { optionId: mOpt3.id, userId: alex.id,    answer: "yes"   },
      { optionId: mOpt3.id, userId: demoUserId, answer: "yes"   },
      { optionId: mOpt4.id, userId: jordan.id,  answer: "maybe" },
      { optionId: mOpt4.id, userId: casey.id,   answer: "yes"   },
      { optionId: mOpt4.id, userId: alex.id,    answer: "maybe" },
      { optionId: mOpt4.id, userId: demoUserId, answer: "no"    },
      // Book poll
      { optionId: bOpt1.id, userId: sam.id,     answer: "yes"   },
      { optionId: bOpt1.id, userId: jordan.id,  answer: "no"    },
      { optionId: bOpt1.id, userId: demoUserId, answer: "maybe" },
      { optionId: bOpt2.id, userId: sam.id,     answer: "maybe" },
      { optionId: bOpt2.id, userId: jordan.id,  answer: "yes"   },
      { optionId: bOpt2.id, userId: demoUserId, answer: "yes"   },
      { optionId: bOpt3.id, userId: sam.id,     answer: "no"    },
      { optionId: bOpt3.id, userId: jordan.id,  answer: "yes"   },
      { optionId: bOpt3.id, userId: demoUserId, answer: "yes"   },
    ],
  });

  // Guarantee the demo user has active owner membership in every demo group.
  // The inline nested creates above should be sufficient, but this upsert acts
  // as a safety net against any edge case where a membership fails to persist.
  await Promise.all(
    [hikeGroup.id, movieGroup.id, bookGroup.id].map((groupId) =>
      prisma.membership.upsert({
        where: { userId_groupId: { userId: demoUserId, groupId } },
        update: { role: "owner", status: "active" },
        create: { userId: demoUserId, groupId, role: "owner", status: "active" },
      })
    )
  );

  return dummyUsers.map((u) => u.id);
}

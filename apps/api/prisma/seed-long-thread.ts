import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { MessageDirection, Role } from '@ticket/shared';
import { prisma } from '../src/db/prisma.js';
import { env } from '../src/env.js';

// Dev data: appends a long, alternating student ↔ admin conversation to one ticket, to try
// the thread UI and the AI summary on a big thread. Run from apps/api:
//   npx tsx prisma/seed-long-thread.ts [ticketId=45]
// Each reply is exactly WORDS_PER_REPLY words. The first new reply comes from whoever didn't
// write the ticket's last message, so the whole thread alternates. Messages are spaced evenly
// between the last message and now (never in the future). Refuses to run twice on a ticket.

const WORDS_PER_REPLY = 40;

/** Student replies, in order. Written for ticket #45 (a SQL exercise that fails its tests). */
const STUDENT_REPLIES = [
  'Thanks again for the quick answer. I attached a screenshot of exercise twelve showing my query and the result grid. The rows match the expected output exactly, yet the checker still says that my answer is wrong. Any idea why?',
  'I ran it again just now and got the same failure. The message says the result set does not match, but it does not say which part. Is there a way to see the expected rows the checker compares against?',
  'I compared them very carefully and noticed my rows come back in a different order. The expected output is sorted by customer name, while mine follows the table order. Could the checker really be failing just because of that difference?',
  'I added ORDER BY customer_name at the end and submitted again. Unfortunately it still fails with exactly the same error message. I double checked the spelling of the column name and it matches the schema shown in the lesson sidebar.',
  'Here is the full query I submitted: SELECT customer_name, SUM(amount) FROM orders GROUP BY customer_name ORDER BY customer_name. It returns twelve rows with totals, and the totals all look correct to me when I compare them with the lesson example.',
  'Oh, I did not realise the column alias mattered. The instructions only asked for the total amount per customer and never mentioned a specific column name. I will add AS total_amount to the sum and try submitting the exercise again.',
  'I changed it to SUM(amount) AS total_amount and submitted. Now the checker says eleven of twelve rows match, which is real progress, but one row is still flagged as wrong. The highlighted row belongs to the customer called Acme Ltd.',
  'For Acme Ltd my own query shows a total of 1520, while the expected output shows 1495. I checked the orders table and there are six orders for them. One order has a negative amount, which looks like a refund.',
  'The lesson text does not say anything about refunds, as far as I can see. I read the whole page twice and the hints section. Should refunds be excluded from the total, or is the expected output simply wrong here?',
  'I tried adding WHERE amount > 0 before the GROUP BY clause. Now Acme Ltd shows 1545, which is even further away from the expected value. So excluding negative amounts makes it worse. I am a bit confused right now.',
  'You are right, there is a status column I completely missed. Some orders are marked cancelled. If I filter on status equals completed, Acme Ltd shows exactly 1495. I will submit again with that filter added and report back soon.',
  'Good news and bad news. The Acme Ltd row now matches, but submitting gives a new error saying the query timed out after five seconds. In the playground it runs instantly, so I do not understand the timeout at all.',
  'I tried three more times over the last hour and every attempt timed out. I also cleared my browser cache and logged out and back in. The playground still runs the same query in well under one second every time.',
  'I am using Firefox version 133 on Windows 11 with no extensions except a password manager. My internet connection is stable, and other exercises in the same course submit fine. Only exercise twelve shows this strange timeout problem so far.',
  'Thanks for checking the logs. So the grader runs my query against a much bigger dataset than the playground? That would explain it completely. Is there something I should change in the query to make it faster on large tables?',
  'I read the indexing lesson you linked, but exercises cannot create indexes, right? The only thing I can change is the query itself. Should I filter the rows before grouping, or is there another trick for making aggregation run faster?',
  'I rewrote the query so the status filter comes first inside a subquery, then grouped the result. It still returns the right totals in the playground. I submitted it and now I am waiting for the grader result to appear.',
  'The grader finally finished and says all twelve rows match. However, the exercise still shows as incomplete in my course progress. The green tick is missing and the next lesson remains locked. Is this something that updates later on automatically?',
  'I waited for about twenty minutes and refreshed the page several times, but the progress bar has not moved. Exercise twelve still shows the grey circle instead of the green tick. The next lesson about joins is also still locked.',
  'Thank you for resetting it manually. I can see the green tick now and the joins lesson has finally unlocked. Out of curiosity, do you know what caused the progress not to update after the grader marked my submission correct?',
  'That makes sense, a stuck job in the queue. I just tried exercise thirteen and it also passed, and the progress updated within a few seconds this time. So whatever you fixed seems to be working fine for me now.',
  'One more question about exercise twelve. My friend in the same course submitted the original query without the status filter and passed. Did the expected output change at some point, or was she perhaps working on an older course version?',
  'Understood, so the dataset was updated last week and older submissions were kept as they were. That explains why her answer passed. Maybe the lesson text could mention the status column, because other students will probably get stuck there too.',
  'Thanks for passing that feedback on to the course team. I really appreciate how patient you have been through all these steps. I learned a lot about grouping, filtering and performance while trying to get this one exercise to pass.',
  'Everything works now, so from my side the ticket can be closed. I will open a new ticket if I hit problems in the joins lesson. Thanks again for all your help and for explaining every step so clearly. Sara',
];

/** Admin replies, in order; reply n answers student reply n. */
const ADMIN_REPLIES = [
  'Thanks for the screenshot. Your query does look correct at first glance. The checker compares the full result set, including column names and row order. Could you run it once more and send the exact error message the checker shows?',
  'The checker does not show the expected rows directly, but the lesson has an Expected output tab next to Your output. Please open both tabs and compare them line by line. Small differences in order or naming often cause this.',
  'Yes, it can. For this exercise the checker requires the rows in the same order as the expected output, because the instructions ask for results sorted by customer. Please add an ORDER BY clause and submit the exercise once again.',
  'Thanks for checking the spelling. Could you paste the complete query you submitted, exactly as it appears in the editor, please? There may be a subtle difference in the selected columns or their names that the checker considers a mismatch.',
  'Thanks, that helps a lot. The expected output names the second column total_amount, while your query leaves it unnamed, so the database calls it sum. The checker compares column names too. Please add an alias to the sum and resubmit.',
  'You are right that the instructions could be clearer about the column name. I have noted it for the course team. Let us know what the checker says after you add the alias, and we will continue from there together.',
  'Good progress. One row left. Could you compare the Acme Ltd values in both tabs and tell us which numbers differ? Also check how many orders Acme Ltd has in the orders table, using a SELECT with a WHERE filter.',
  'Interesting find. Before deciding anything about refunds, please look at all the columns in the orders table, not only the amount. There may be another column that tells you which orders should count towards the customer total in this exercise.',
  'The expected output is correct, and refunds should be included. Please do not filter on the amount. Instead, look at every column of the orders table again carefully. One of them describes the state of each order, which matters here.',
  'That confusion is completely understandable. Filtering by amount removes the refund, which pushes the total up. The real difference comes from orders that never completed. Check the status column and see which Acme Ltd orders are not marked as completed.',
  'Exactly, cancelled orders should not count towards the total. Filtering on status equals completed is exactly the intended solution. Please submit the updated query and let us know the result. Hopefully the checker accepts every single row this time around.',
  'Thanks for the details. A timeout on submission but not in the playground usually means something different about the grading environment. Could you please try submitting a couple more times and tell us your browser and operating system versions, please?',
  'Thanks for trying all of that. I will check the grader logs for your account and exercise twelve specifically. Please do not resubmit for now, so the logs stay easy to read. I will get back to you very shortly.',
  'Thanks, your setup is fine. The logs show the grader runs exercise twelve against a dataset with two million orders, while the playground uses a small sample. Your query is correct, but it is too slow for the larger dataset.',
  'Yes, exactly. Aggregating two million rows without narrowing them first takes quite a while. Take a look at the lesson about query performance, especially the section on filtering early. Reducing the rows before grouping usually makes a really big difference.',
  'Correct, exercises cannot create indexes. Filtering before grouping is definitely the right idea. Try applying the status filter as early as possible, for example inside a subquery or a common table expression, and only then group by the customer name.',
  'That approach should work really well. Grading on the large dataset can take up to a minute when the queue is busy, so please give it some time. Let us know what the grader reports once the result finally appears.',
  'Progress usually updates within a minute or two of a correct submission. Please wait a little longer and then refresh the page. If the green tick still does not appear after twenty minutes, tell us and we will check it.',
  'Thanks for waiting patiently. I found your correct submission in our system, but the progress update did not go through. I have marked exercise twelve as complete manually. Please refresh the page and check whether the next lesson unlocks now.',
  'Our engineers found that one background job had got stuck in the queue earlier today, so several progress updates were delayed. They have now fixed the job and processed the backlog. New submissions should update your progress within seconds again.',
  'Great to hear that exercise thirteen updated straight away. That confirms the queue is healthy again. If you notice any delay in the joins lessons, let us know right away and include the exercise number and the time you submitted.',
  'Good question. Last week the course team updated the dataset for exercise twelve and added cancelled orders. Submissions graded before the update kept their result, so your friend passed with the old data. Both outcomes are correct for their versions.',
  'That is a very good suggestion, Sara. I have forwarded it to the course team, asking them to mention the status column and cancelled orders in the exercise instructions. Thank you for taking the time to share this helpful feedback.',
  'You are very welcome, Sara. You did all the hard work yourself, and the questions you asked helped us find two real issues: the stuck progress queue and the unclear exercise instructions. That is genuinely useful for everyone else too.',
  'Thank you, Sara. I am glad everything works now. I will mark this ticket as resolved. If you run into any trouble in the joins lessons, reply or open a new ticket. Good luck with the rest of the course!',
];

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

async function main() {
  const ticketId = Number(process.argv[2] ?? 45);
  if (!Number.isInteger(ticketId) || ticketId < 1)
    throw new Error(`Invalid ticket id: ${process.argv[2]}`);

  const wrong = [...STUDENT_REPLIES, ...ADMIN_REPLIES].filter(
    (r) => wordCount(r) !== WORDS_PER_REPLY,
  );
  if (wrong.length > 0 || STUDENT_REPLIES.length !== ADMIN_REPLIES.length) {
    throw new Error(
      `Every reply must have ${WORDS_PER_REPLY} words; wrong: ${wrong.map((r) => `${wordCount(r)}: ${r.slice(0, 40)}…`).join(' | ')}`,
    );
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      studentName: true,
      studentEmail: true,
      messages: {
        select: { direction: true, sentAt: true },
        orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }],
        take: 1,
      },
    },
  });
  if (!ticket) throw new Error(`Ticket #${ticketId} not found`);

  const marker = `seed-thread-${ticketId}-`;
  const already = await prisma.message.count({
    where: { ticketId, emailMessageId: { startsWith: marker } },
  });
  if (already > 0) {
    throw new Error(`Ticket #${ticketId} already has ${already} seeded replies; not adding more.`);
  }

  const admin = await prisma.user.findFirst({
    where: { role: Role.Admin, deletedAt: null },
    select: { name: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!admin) throw new Error('No active admin user; run db:seed first');

  // Start with whoever didn't write the last message, so the whole thread alternates.
  const last = ticket.messages[0];
  const studentFirst = last?.direction !== MessageDirection.Inbound;
  const pairs = STUDENT_REPLIES.map((student, i) => ({ student, admin: ADMIN_REPLIES[i]! }));
  const ordered = pairs.flatMap(({ student, admin: reply }) =>
    studentFirst
      ? [
          { direction: MessageDirection.Inbound, body: student },
          { direction: MessageDirection.Outbound, body: reply },
        ]
      : [
          { direction: MessageDirection.Outbound, body: reply },
          { direction: MessageDirection.Inbound, body: student },
        ],
  );

  // Evenly spaced between the last message (or a day ago) and now.
  const now = Date.now();
  const start = last ? last.sentAt.getTime() : now - 24 * 60 * 60 * 1000;
  const step = Math.max(1000, Math.floor((now - start) / (ordered.length + 1)));
  const supportDomain = env.SUPPORT_EMAIL.split('@')[1] ?? 'example.com';

  const data = ordered.map((m, i) => {
    const inbound = m.direction === MessageDirection.Inbound;
    return {
      ticketId,
      direction: m.direction,
      fromName: inbound ? ticket.studentName : admin.name,
      fromEmail: inbound ? ticket.studentEmail : env.SUPPORT_EMAIL,
      body: m.body,
      textBody: m.body,
      emailMessageId: `${marker}${i + 1}-${randomUUID()}@${supportDomain}`,
      sentAt: new Date(Math.min(now, start + step * (i + 1))),
    };
  });

  await prisma.$transaction([
    prisma.message.createMany({ data }),
    prisma.ticket.update({
      where: { id: ticketId },
      data: { lastMessageAt: data[data.length - 1]!.sentAt },
    }),
  ]);

  const students = data.filter((m) => m.direction === MessageDirection.Inbound).length;
  console.log(
    `Added ${data.length} replies to ticket #${ticketId} (${students} from ${ticket.studentName}, ${data.length - students} from ${admin.name}), ${WORDS_PER_REPLY} words each.`,
  );
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}

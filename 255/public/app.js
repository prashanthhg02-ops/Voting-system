const pollList = document.querySelector("#poll-list");

function createPollCard(poll) {
  const card = document.createElement("article");
  card.className = "poll-card";

  const topLine = document.createElement("div");
  topLine.className = "card-topline";
  const tag = document.createElement("span");
  tag.className = `status-tag ${poll.status === "open" ? "status-open" : "status-closed"}`;
  tag.textContent = poll.status === "open" ? "● Open poll" : "Poll closed";
  const total = document.createElement("span");
  total.className = "vote-count";
  total.textContent = `${poll.totalVotes} ${poll.totalVotes === 1 ? "vote" : "votes"}`;
  topLine.append(tag, total);

  const heading = document.createElement("h2");
  heading.className = "poll-question";
  heading.textContent = poll.question;
  card.append(topLine, heading);

  const form = document.createElement("form");
  form.className = "vote-form";
  const resultsShown = poll.hasVoted || poll.status !== "open";

  for (const option of poll.options) {
    const label = document.createElement("label");
    label.className = `option ${resultsShown ? "option-result" : ""}`;
    if (resultsShown && poll.totalVotes > 0) {
      const bar = document.createElement("span");
      bar.className = "result-bar";
      bar.style.width = `${Math.round((option.votes / poll.totalVotes) * 100)}%`;
      label.append(bar);
    }

    const input = document.createElement("input");
    input.type = "radio";
    input.name = `poll-${poll.id}`;
    input.value = option.id;
    input.disabled = resultsShown;

    const optionName = document.createElement("span");
    optionName.className = "option-name";
    optionName.textContent = option.label;
    const result = document.createElement("span");
    result.className = "option-result-value";
    result.textContent = resultsShown
      ? `${option.votes} · ${poll.totalVotes
        ? Math.round((option.votes / poll.totalVotes) * 100)
        : 0}%`
      : "";

    label.append(input, optionName, result);
    form.append(label);
  }

  const actionRow = document.createElement("div");
  actionRow.className = "action-row";
  const message = document.createElement("p");
  message.className = "form-message";
  message.setAttribute("role", "status");
  const button = document.createElement("button");
  button.className = "vote-button";
  button.type = "submit";
  button.textContent = poll.hasVoted
    ? "Vote recorded"
    : poll.status !== "open"
      ? "Voting closed"
      : "Cast your vote";
  button.disabled = resultsShown;
  actionRow.append(message, button);
  form.append(actionRow);

  if (resultsShown) {
    const note = document.createElement("p");
    note.className = "results-note";
    note.textContent = poll.hasVoted
      ? "Thanks for taking part. Your vote is in."
      : "Results are shown below.";
    card.append(form, note);
  } else {
    card.append(form);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const selected = form.querySelector('input[type="radio"]:checked');
    if (!selected) {
      message.textContent = "Select an option before voting.";
      message.classList.add("message-error");
      return;
    }

    button.disabled = true;
    button.textContent = "Submitting…";
    message.textContent = "";
    message.classList.remove("message-error");
    try {
      const response = await fetch(`/api/polls/${encodeURIComponent(poll.id)}/votes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ optionId: selected.value })
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Your vote could not be submitted.");
      }
      await loadPolls();
    } catch (error) {
      message.textContent = error.message;
      message.classList.add("message-error");
      button.disabled = false;
      button.textContent = "Cast your vote";
    }
  });

  return card;
}

async function loadPolls() {
  try {
    const response = await fetch("/api/polls");
    if (!response.ok) {
      throw new Error("Could not load polls. Please refresh the page.");
    }
    const polls = await response.json();
    pollList.replaceChildren();
    if (polls.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "There are no polls yet.";
      pollList.append(empty);
      return;
    }
    for (const poll of polls) {
      pollList.append(createPollCard(poll));
    }
  } catch (error) {
    pollList.replaceChildren();
    const notice = document.createElement("p");
    notice.className = "empty-state message-error";
    notice.textContent = error.message;
    pollList.append(notice);
  }
}

loadPolls();

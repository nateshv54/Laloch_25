let extractedRows = [];
let currentMode = "table";

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const stored = await chrome.storage.local.get(["scrapedData", "scrapeMode"]);
    if (stored.scrapeMode) {
      setScrapeMode(stored.scrapeMode);
    }
    if (stored.scrapedData && stored.scrapedData.length > 0) {
      extractedRows = stored.scrapedData;
      renderTable(extractedRows);
    }
  } catch (e) {}
  updateStatusBadge();
});

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

document.querySelectorAll(".mode-option").forEach((opt) => {
  opt.addEventListener("click", () => {
    setScrapeMode(opt.dataset.mode);
  });
});

function setScrapeMode(mode) {
  currentMode = mode;
  document.querySelectorAll(".mode-option").forEach((opt) => {
    opt.classList.toggle("active", opt.dataset.mode === mode);
  });

  const scrapeBtn = document.getElementById("scrapeBtn");
  const col1 = document.getElementById("col1Header");
  const col2 = document.getElementById("col2Header");

  if (mode === "table") {
    scrapeBtn.textContent = "Extract Tabular Data";
    col1.textContent = "Category / Item";
    col2.textContent = "Value / Rate";
  } else {
    scrapeBtn.textContent = "Extract Textual Data";
    col1.textContent = "Section / Type";
    col2.textContent = "Extracted Text";
  }

  chrome.storage.local.set({ scrapeMode: mode });
  updateStatusBadge();
}

function updateStatusBadge() {
  const text = document.getElementById("aiStatusText");
  if (text) {
    const modeLabel = currentMode === "table" ? "Tabular" : "Textual";
    text.textContent = "Offline Engine: Ready (" + extractedRows.length + " " + modeLabel + " items)";
  }
}

async function runPageScraper() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    args: [currentMode],
    func: (mode) => {
      const data = [];

      if (mode === "table") {
        const rows = document.querySelectorAll("table tr");
        rows.forEach((row) => {
          const cells = row.querySelectorAll("td");
          if (cells.length === 2) {
            const col1 = cells[0].innerText.trim();
            const col2 = cells[1].innerText.replace(/\n+/g, " | ").trim();
            if (col1 && col2) data.push({ col1, col2 });
          } else if (cells.length >= 3) {
            const col1 = cells[0].innerText.trim() + " - " + cells[1].innerText.trim();
            const col2 = cells[2].innerText.replace(/\n+/g, " | ").trim();
            if (col1 && col2) data.push({ col1, col2 });
          }
        });
      } else {
        const blocks = document.body.querySelectorAll("h1, h2, h3, h4, p, li");
        let currentHeading = "General Content";
        const seen = new Set();

        blocks.forEach((el) => {
          if (el.offsetParent === null) return;
          if (el.closest("nav, header, footer, aside, script, style, table, [aria-hidden='true'], [hidden]")) {
            return;
          }

          const text = el.innerText.replace(/\s+/g, " ").trim();
          if (!text || text.length < 15 || seen.has(text)) return;
          seen.add(text);

          if (/^H[1-4]$/.test(el.tagName)) {
            currentHeading = text;
            data.push({ col1: "Heading (" + el.tagName + ")", col2: text });
          } else {
            data.push({ col1: currentHeading, col2: text });
          }
        });
      }
      return data;
    },
  });

  extractedRows = results[0].result || [];
  await chrome.storage.local.set({ scrapedData: extractedRows });
  updateStatusBadge();
  return extractedRows;
}

document.getElementById("scrapeBtn").addEventListener("click", async () => {
  const statusEl = document.getElementById("status");
  statusEl.className = "status";
  statusEl.textContent = currentMode === "table" ? "Scanning page tables..." : "Scanning page text...";

  try {
    const rows = await runPageScraper();
    if (rows.length > 0) {
      statusEl.className = "status success";
      statusEl.textContent = "Extracted " + rows.length + (currentMode === "table" ? " table rows." : " text blocks.");
      renderTable(rows);
    } else {
      statusEl.className = "status error";
      statusEl.textContent = "No data or no necessary data is present on this page.";
      document.getElementById("previewBox").style.display = "none";
      document.getElementById("downloadBtn").style.display = "none";
    }
  } catch (err) {
    statusEl.className = "status error";
    statusEl.textContent = "Error: " + err.message;
  }
});

function renderTable(rows) {
  const tableBody = document.getElementById("tableBody");
  tableBody.innerHTML = "";
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td><strong>" + escapeHTML(row.col1) + "</strong></td><td>" + escapeHTML(row.col2) + "</td>";
    tableBody.appendChild(tr);
  });
  document.getElementById("previewBox").style.display = "block";
  document.getElementById("downloadBtn").style.display = "block";
  updateStatusBadge();
}
document.getElementById("sendBtn").addEventListener("click", handleChat);
document.getElementById("userPrompt").addEventListener("keypress", (e) => {
  if (e.key === "Enter") handleChat();
});

async function handleChat() {
  const inputEl = document.getElementById("userPrompt");
  const question = inputEl.value.trim();
  if (!question) return;

  appendMessage(question, "user");
  inputEl.value = "";

  if (extractedRows.length === 0) {
    appendMessage("Fetching " + (currentMode === "table" ? "tabular" : "textual") + " data from the current page first...", "bot");
    try {
      await runPageScraper();
      if (extractedRows.length > 0) renderTable(extractedRows);
    } catch (e) {}
  }

  if (extractedRows.length === 0) {
    appendMessage("No data or no necessary data is present on this page to analyze.", "bot");
    return;
  }

  const reply = analyzeDataOffline(question, extractedRows);
  appendMessage(reply, "bot");
}

function analyzeDataOffline(query, rows) {
  const q = query.toLowerCase();

  const parsed = rows.map((r) => {
    const matches = [...r.col2.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => parseFloat(m[1]));
    const minPct = matches.length ? Math.min(...matches) : null;
    const maxPct = matches.length ? Math.max(...matches) : null;
    return { ...r, matches, minPct, maxPct };
  });

  if (q.includes("summary") || q.includes("summarize") || q.includes("overview") || q.includes("how many")) {
    const withRates = parsed.filter((r) => r.minPct !== null);
    let summary = "Dataset Summary (" + rows.length + (currentMode === "table" ? " table rows):\n" : " text blocks):\n");

    if (withRates.length > 0) {
      const lowest = [...withRates].sort((a, b) => a.minPct - b.minPct)[0];
      const highest = [...withRates].sort((a, b) => b.maxPct - a.maxPct)[0];
      summary += "• Lowest percentage found: " + lowest.col1 + " (" + lowest.minPct + "%)\n";
      summary += "• Highest percentage found: " + highest.col1 + " (" + highest.maxPct + "%)\n";
    } else {
      const headings = [...new Set(rows.map((r) => r.col1))].slice(0, 5);
      summary += "• Main sections covered: " + headings.join(", ") + "\n";
    }
    summary += "\nTip: Ask for any keyword/topic, 'lowest', 'highest', or 'calculate 1500 for [Item]'.";
    return summary;
  }

  if (q.includes("lowest") || q.includes("minimum") || q.includes("cheapest") || q.includes("min ")) {
    const valid = parsed.filter((r) => r.minPct !== null).sort((a, b) => a.minPct - b.minPct).slice(0, 5);
    if (!valid.length) return "No percentage rates found in the extracted data to compare.";
    return "Top 5 Lowest Rates:\n" + valid.map((r, i) => (i + 1) + ". " + r.col1 + ": " + r.col2).join("\n");
  }

  if (q.includes("highest") || q.includes("maximum") || q.includes("most expensive") || q.includes("max ")) {
    const valid = parsed.filter((r) => r.maxPct !== null).sort((a, b) => b.maxPct - a.maxPct).slice(0, 5);
    if (!valid.length) return "No percentage rates found in the extracted data to compare.";
    return "Top 5 Highest Rates:\n" + valid.map((r, i) => (i + 1) + ". " + r.col1 + ": " + r.col2).join("\n");
  }

  const numMatch = q.match(/(?:₹|rs\.?|inr|\$)?\s*(\d+(?:,\d+)*(?:\.\d+)?)/);
  if ((q.includes("calc") || q.includes("fee") || q.includes("cost") || q.includes("price")) && numMatch) {
    const amount = parseFloat(numMatch[1].replace(/,/g, ""));
    const matchedRow = findBestMatch(q, parsed);

    if (matchedRow && matchedRow.matches.length > 0) {
      const calcLines = matchedRow.matches.map((pct) => {
        const fee = ((amount * pct) / 100).toFixed(2);
        return "• At " + pct + "%: ₹" + fee + " (Net payout: ₹" + (amount - fee).toFixed(2) + ")";
      });
      return "Estimate for ₹" + amount + " under \"" + matchedRow.col1 + "\":\nDetails: " + matchedRow.col2 + "\n\n" + calcLines.join("\n");
    }
  }

  const stopWords = new Set(["what", "is", "the", "for", "of", "in", "show", "me", "find", "get", "rate", "fee", "fees", "pricing", "about", "tell", "how", "much"]);
  const keywords = q.replace(/[^\w\s]/g, "").split(/\s+/).filter((w) => w.length > 2 && !stopWords.has(w));

  if (keywords.length > 0) {
    const matches = rows.filter((r) => {
      const text = (r.col1 + " " + r.col2).toLowerCase();
      return keywords.some((kw) => text.includes(kw));
    });

    if (matches.length > 0) {
      const top = matches.slice(0, 5);
      const extra = matches.length > 5 ? "\n...and " + (matches.length - 5) + " more matching items." : "";
      return "Found " + matches.length + " matching result(s):\n\n" + top.map((r) => "• [" + r.col1 + "]\n  " + r.col2).join("\n\n") + extra;
    }
  }

  return "I couldn't find an exact match for \"" + query + "\". Try asking:\n• \"Summarize data\"\n• \"Highest rates\" or \"Lowest rates\"\n• \"Calculate 1200 for [Item]\"\n• Or type any keyword from the page";
}

function findBestMatch(query, parsedRows) {
  const words = query.replace(/[^\w\s]/g, "").split(/\s+/).filter((w) => w.length > 2);
  let best = null;
  let bestScore = 0;

  for (const row of parsedRows) {
    const combined = (row.col1 + " " + row.col2).toLowerCase();
    let score = 0;
    for (const w of words) {
      if (combined.includes(w)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }
  return best;
}

function appendMessage(text, sender) {
  const chatBox = document.getElementById("chatBox");
  const div = document.createElement("div");
  div.className = "msg " + sender;
  div.textContent = text;
  chatBox.appendChild(div);
  chatBox.scrollTop = chatBox.scrollHeight;
  return div;
}

function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

document.getElementById("downloadBtn").addEventListener("click", () => {
  const headers = currentMode === "table"
    ? ["Category / Item", "Value / Rate"]
    : ["Section / Type", "Extracted Text"];

  const csvContent = [
    headers,
    ...extractedRows.map((row) => [
      "\"" + row.col1.replace(/"/g, "\"\"") + "\"",
      "\"" + row.col2.replace(/"/g, "\"\"") + "\""
    ])
  ].map((e) => e.join(",")).join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = currentMode === "table" ? "tabular_data.csv" : "textual_data.csv";
  a.click();
});

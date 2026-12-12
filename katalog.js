{
  const controls = document.querySelector(".catalogue-controls");
  const categories = controls.querySelector(".catalogue-categories");
  const result = document.querySelector(".catalogue-result");
  const { query, platform, price } = controls.elements;
  const locale = document.documentElement.lang;
  const forSearch = text => text.toLocaleLowerCase(locale).normalize("NFKD")
    .replace(/[\p{M}\u00ad]/gu, "").replace(/ß/g, "ss");
  const groups = [...document.querySelectorAll(".home-catalogue .catalogue")].map(section => {
    const name = section.querySelector(".category-name").textContent.trim();
    const cards = [...section.querySelectorAll(".entries-cards > li")].map(item => {
      const platforms = item.querySelector(".entry-platforms").textContent.split(",").map(value => value.trim());
      const priceLabel = item.querySelector("[data-price]");
      const listLabel = document.getElementById(item.parentElement.getAttribute("aria-labelledby"));
      const words = [name, listLabel?.textContent, item.querySelector("h3").textContent,
        item.querySelector(".entry-copy p").textContent, priceLabel.textContent, ...platforms];
      return { item, platforms, price: priceLabel.dataset.price, keywords: forSearch(words.join(" ")) };
    });
    const button = document.createElement("button");
    button.type = "button";
    button.value = section.id;
    button.textContent = name;
    button.setAttribute("aria-pressed", "false");
    if (cards.length) categories.append(button);
    return { section, cards };
  });

  const cards = groups.flatMap(group => group.cards);
  const priceNames = new Map([["free", controls.dataset.free], ["paid", controls.dataset.paid]]);
  for (const [select, values] of [
    [platform, cards.flatMap(card => card.platforms)],
    [price, cards.map(card => card.price)],
  ]) {
    const choices = [...new Set(values)].filter(Boolean);
    if (choices.length < 2) continue;
    choices.sort((a, b) => a.localeCompare(b, locale));
    for (const choice of choices) {
      select.add(new Option(select === price ? priceNames.get(choice) ?? choice : choice, choice));
    }
    select.hidden = false;
  }

  let category = "";
  function filter() {
    const words = forSearch(query.value).trim().split(/\s+/).filter(Boolean);
    let count = 0;
    for (const { section, cards } of groups) {
      let groupCount = 0;
      for (const card of cards) {
        const matches = (!category || category === section.id) &&
          (!platform.value || card.platforms.includes(platform.value)) &&
          (!price.value || card.price === price.value) &&
          words.every(word => card.keywords.includes(word));
        card.item.hidden = !matches;
        if (matches) groupCount++;
      }
      section.hidden = groupCount === 0;
      count += groupCount;
    }
    result.classList.toggle("no-results", count === 0);
    result.textContent = count === 0 ? result.dataset.empty
      : count === 1 ? result.dataset.one : result.dataset.many.replace("{count}", count);
  }

  categories.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    category = button.value;
    for (const choice of categories.querySelectorAll("button")) {
      choice.setAttribute("aria-pressed", String(choice === button));
    }
    filter();
  });
  query.addEventListener("input", filter);
  platform.addEventListener("change", filter);
  price.addEventListener("change", filter);
  controls.addEventListener("submit", event => event.preventDefault());
  controls.hidden = false;
  filter();
}

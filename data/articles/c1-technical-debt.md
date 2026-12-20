---
title: Borrowing From the Future
title_az: Gələcəkdən borc almaq
level: C1
topic: it
names: Ward Cunningham
summary_az: "Texniki borc" anlayışı: tez həll yolları niyə sonradan baha başa gəlir və komandalar bunu necə idarə edir.
glossary:
  technical debt: texniki borc
  refactoring: kodun davranışını dəyişmədən strukturunu yaxşılaşdırmaq
  codebase: layihənin bütün kodu
  workaround: müvəqqəti həll yolu
  shortcuts: qısa yollar
  shortcut: qısa yol
  metaphor: metafora, bənzətmə
---
Every software team eventually faces the same dilemma. A feature has to be delivered by Friday, and there are two ways to build it: a clean, well-structured solution that will take two weeks, or a quick workaround that can be finished in two days. Very often, the quick option wins. The code works, the customer is satisfied, and everyone moves on. Months later, however, the team discovers that every new change in that part of the system takes longer than expected, introduces unexpected bugs, and requires an explanation from the one person who still remembers how it works.

In 1992, the programmer Ward Cunningham proposed a metaphor for this situation: technical debt. Taking a shortcut, he suggested, is like borrowing money. It allows you to get something now that you could not otherwise afford, and in moderation that can be perfectly sensible. But the debt carries interest. Each time someone has to work around the awkward code, the team pays a little of that interest in the form of extra time and effort. If the debt is never repaid, the interest eventually consumes most of the team's capacity, and progress slows to a crawl.

The metaphor has proved remarkably useful, partly because it translates an engineering concern into language that managers and business leaders already understand. A developer who says "this code is ugly" is easily ignored; one who says "we are spending a third of every sprint servicing a debt we took on last year" is more likely to be heard.

Not all technical debt is the result of conscious decisions. Some accumulates gradually, as requirements change and code written for one purpose is stretched to serve another. Some arises simply because the team has learned more since the code was written and now sees a better design. And some is, frankly, the consequence of carelessness. Distinguishing between these kinds matters, because they call for different responses.

Experienced teams rarely aim to eliminate debt entirely, which would be both impossible and wasteful. Instead, they try to make it visible and manageable. They record known shortcuts, allocate a regular share of their time to refactoring, and improve code incrementally whenever they have to touch it anyway, following the principle of leaving it slightly better than they found it. Automated tests play a central role, since they make it possible to restructure code with confidence that its behavior has not changed.

Ultimately, technical debt is less a technical problem than a question of judgment. Borrowing can be a smart investment or a slow disaster, and the difference usually lies in whether anyone is keeping track of what is owed.

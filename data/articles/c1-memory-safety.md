---
title: The Trouble With Memory
title_az: Yaddaşla bağlı problem
level: C1
topic: it
names: C, Rust, Microsoft, Google, Chrome, Java, Python
summary_az: C dilində yaddaş xətaları, onların niyə təhlükəli olduğu və müasir dillərin bu problemi necə həll etdiyi.
glossary:
  memory safety: yaddaş təhlükəsizliyi
  buffer: bufer, müvəqqəti yaddaş sahəsi
  buffer overflow: buferin daşması
  pointer: göstərici (pointer)
  pointers: göstəricilər
  vulnerabilities: zəifliklər, boşluqlar
  vulnerability: zəiflik, boşluq
  compiler: kompilyator
  garbage collector: zibil toplayıcı (yaddaşı avtomatik təmizləyən mexanizm)
  allocate: (yaddaş) ayırmaq
  allocated: ayrılmış
---
For half a century, C has been the language in which much of the world's foundational software is written. Operating system kernels, databases, network equipment, and the interpreters of other programming languages are frequently built in C or its close relative, C++. The reason is control: C lets programmers manage memory directly, deciding exactly when it is allocated, how it is laid out, and when it is released. That control makes C fast and predictable, but it also places an enormous burden on the programmer, because the language itself does almost nothing to prevent mistakes.

Consider the classic buffer overflow. A program sets aside space for, say, sixteen characters and then copies a longer string into it. C does not check whether the data fits; it simply keeps writing, overwriting whatever happens to lie beyond the end of the buffer. In the best case, the program crashes. In the worst case, an attacker who controls the input can carefully craft it so that the overwritten memory changes what the program does next, potentially allowing them to run their own code on the machine.

Buffer overflows are only one member of a larger family. A program may continue to use a pointer after the memory it refers to has been freed, a bug known as "use after free." It may free the same memory twice, or read memory that was never initialized. What these errors have in common is that the compiler usually accepts them without complaint, and they may lie dormant for years before someone triggers them, by accident or on purpose.

The scale of the problem is striking. Both Microsoft and the team behind Google's Chrome browser have reported that roughly seventy percent of the serious security vulnerabilities they fix are caused by memory safety issues. Despite decades of tools, careful coding guidelines, and code review, the same categories of bugs keep reappearing.

This has prompted a shift in thinking. Rather than relying on programmers never to make mistakes, many engineers now argue that the language should make such mistakes impossible, or at least much harder. Languages like Java and Python achieve this with a garbage collector, which frees memory automatically, at some cost in performance and predictability. Rust takes a different approach: its compiler enforces strict rules about who "owns" each piece of memory and how long references to it may live, rejecting programs that could misuse it, while still producing code that runs as fast as C.

None of this makes C obsolete. Enormous amounts of essential C code will remain in use for decades, and learning C remains one of the best ways to understand what a computer is actually doing. But it does explain why anyone who writes C today should treat every pointer and every buffer with deep suspicion.

# Cadence

Cadence is a course platform: instructors publish courses and students buy and take them.

## Language

### People

**Student**:
A person who buys and takes courses.
_Avoid_: Learner, Customer

**Instructor**:
A person who creates, publishes, and manages their own courses and views their enrolled Students.
_Avoid_: Teacher, Author, Creator

**Platform Admin**:
A person who operates Cadence, manages platform-wide records, and decides Refund Requests.
_Avoid_: Admin, Staff

### Purchases

**Enrollment**:
A Student's access to a course, either Active or Ended (such as after an Approved Refund Request). A Student may have multiple Enrollments for the same course over time if they re-enroll.

**Team Licence**:
A purchase of several places in a course for a team.

**Team Seat**:
One place in a Team Licence. It is Claimed once a Student redeems it.
_Avoid_: Coupon

**PPP**:
Purchasing Power Parity: a country-based discount that lowers a course's price where purchasing power is lower, and restricts course access to the purchase country.

### Refunds

**Refund Request**:
A Student's request to get their money back for a purchase. It starts Open and ends Approved or Declined.
_Avoid_: Cancellation, Reversal, Chargeback

**Open Refund Request**:
A Refund Request waiting for a Platform Admin to decide.

**Approved Refund Request**:
A Refund Request a Platform Admin accepted. It leads to a Refund and ends the Student's access to the course.

**Declined Refund Request**:
A Refund Request a Platform Admin turned down. No money is returned and access stays.

**Refund**:
Money returned to a Student for a purchase. It starts Pending and ends Issued or Failed.

**Pending Refund**:
A Refund whose money has not been sent yet.

**Issued Refund**:
A Refund whose money was sent to the Student.

**Failed Refund**:
A Refund whose money could not be sent.

**Refund Window**:
The 14 calendar days after a purchase, including the 14th day, during which a Student may raise a Refund Request.

**Refundable Amount**:
What the Student paid for the purchase, after any PPP, never the list price.

**Refundable**:
A purchase is Refundable when it is inside its Refund Window, the Student has under two hours Watched and under 50% of lessons completed, it is not a Team Licence with a Claimed Team Seat, and it has no Open or Approved Refund Request (a Declined Refund Request does not block raising a new one).

**Watched**:
Video time a Student has played in a course: the furthest point reached in each lesson, added up. Not lessons opened.
_Avoid_: Viewed, Progress

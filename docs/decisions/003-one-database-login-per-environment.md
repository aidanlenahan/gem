# 003: One database login per environment, no superuser

**Status:** accepted, 2026-12-10

**Choice.** Production and staging each have their own database and their own
login, which can reach only that database and holds no admin rights. The
production database is named `gem_prod`.

**Why.** Both apps used to log in as the database superuser, and production
lived in a database named `gem_dev`, the default that the seed script and
integration tests use. One mistyped command could have written test data into
production.

**Rules that follow.** Never seed, migrate by hand or run integration tests
against `gem_prod`. The integration tests refuse any database whose name
contains "prod".

**Revisit if** the environments move to separate database servers.

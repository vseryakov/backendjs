#!/bin/sh

rm -f var/test.db

bksh -db-create-tables \
     -app-log info \
     -app-config tests/bkjs.conf \
     -app-roles ${1:-sqlite},users \
     -cache-dbcache db:// \
     -queue-dbqueue db:// \
     -db-config-table bk_config

bksh -app-config tests/bkjs.conf -app-roles ${1:-sqlite},users -user-add login test name test secret test roles test
bksh -app-config tests/bkjs.conf -app-roles ${1:-sqlite},users -user-add login admin name admin secret admin roles admin
bksh -app-config tests/bkjs.conf -app-roles ${1:-sqlite},users -user-add-token type api name api roles api id 00000000000000000000000000000000

nats stream add --subjects 'nats,nats.*' --defaults nats

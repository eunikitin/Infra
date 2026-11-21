FROM smallstep/step-ca:0.30.2@sha256:a2b17872915c193259b75a5474c398326f41bd199f0842093e52cf4182bc8270

USER root
RUN apk add --no-cache openssl
COPY --chmod=755 ca.sh certificates.sh common.sh init.sh /opt/pki/
COPY server.tpl /opt/pki/server.tpl
USER step
ENV STEPPATH=/tmp/step
ENTRYPOINT ["/opt/pki/certificates.sh"]

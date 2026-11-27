FROM --platform=$BUILDPLATFORM golang:1.27.4-bookworm@sha256:ce59b41415e2524ae99926fe1f37ce48ba8c194dcbd2a56a65436cdcefa2bd34 AS build

WORKDIR /src

# The provider's release mirror at v1.111.0, pinned to the tag's commit.
ADD --checksum=sha256:3d0619d77d5ae517dd2cb8655c3bf50251759148d2ca7b054085d77d8af8f8e4 https://codeload.github.com/BerriAI/terraform-provider-litellm/tar.gz/3cc2ecf469de7378f2b84d8a9ef1b874869e3609 /tmp/provider.tar.gz
RUN tar -xzf /tmp/provider.tar.gz --strip-components=1
RUN go mod download

COPY provider.patch /tmp/provider.patch
RUN git apply /tmp/provider.patch
COPY resource_routing_groups.go litellm/resource_routing_groups.go

ARG PROVIDER_VERSION=1.111.0-infra.3
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=linux GOARCH="${TARGETARCH}" GOTOOLCHAIN=local go build -mod=readonly -trimpath -buildvcs=false \
    -o "/mirror/registry.terraform.io/berriai/litellm/${PROVIDER_VERSION}/linux_${TARGETARCH}/terraform-provider-litellm_v${PROVIDER_VERSION}" . \
    && cp LICENSE "/mirror/registry.terraform.io/berriai/litellm/${PROVIDER_VERSION}/linux_${TARGETARCH}/"

FROM scratch AS provider-mirror
COPY --from=build /mirror /

FROM ghcr.io/opentofu/opentofu:1.13.9-minimal@sha256:84af0049634b7a7c455ab79c485818a8ef7f775cad3b2d42ce1c98ade720b5d1 AS tofu
FROM alpine:3.24.0@sha256:a2d49ea686c2adfe3c992e47dc3b5e7fa6e6b5055609400dc2acaeb241c829f4
COPY --from=tofu /usr/local/bin/tofu /usr/local/bin/tofu
COPY --from=provider-mirror / /opt/provider-mirror
COPY provider.tfrc /opt/provider.tfrc
ADD --chmod=0444 --checksum=sha256:d50b6749506d97e5f334dbabcb666eb1689f423cf3e88cfabdcf3c536b873068 https://raw.githubusercontent.com/openai/codex/rust-v0.172.0/codex-rs/models-manager/models.json /opt/codex/models.json
ENV TF_CLI_CONFIG_FILE=/opt/provider.tfrc
ENTRYPOINT ["tofu"]
